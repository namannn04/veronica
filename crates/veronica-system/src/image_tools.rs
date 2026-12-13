use anyhow::{bail, ensure, Context, Result};
use base64::{engine::general_purpose::STANDARD, Engine};
use image::{DynamicImage, ImageFormat, ImageReader};
use std::io::Cursor;

pub const MAX_BYTES: usize = 20 * 1024 * 1024;
const MAX_PIXELS: u64 = 16_000_000;

pub struct Source {
    pub pixels: DynamicImage,
    pub format: &'static str,
    pub svg: Option<Vec<u8>>,
}

pub fn decode(bytes: &[u8]) -> Result<Source> {
    ensure!(bytes.len() <= MAX_BYTES, "Image must be at most 20 MiB");
    if let Ok(format) = image::guess_format(bytes) {
        ensure!(
            matches!(format, ImageFormat::Png | ImageFormat::Jpeg),
            "Choose PNG, JPG/JPEG or SVG"
        );
        let reader = ImageReader::with_format(Cursor::new(bytes), format);
        let (width, height) = reader.into_dimensions()?;
        check_size(width, height)?;
        let pixels = image::load_from_memory_with_format(bytes, format)?;
        return Ok(Source {
            pixels,
            svg: None,
            format: if format == ImageFormat::Png {
                "PNG"
            } else {
                "JPG"
            },
        });
    }
    let mut options = resvg::usvg::Options::default();
    options.image_href_resolver.resolve_string = Box::new(|_, _| None);
    options.fontdb_mut().load_system_fonts();
    let tree = resvg::usvg::Tree::from_data(bytes, &options)
        .context("Choose a valid PNG, JPG/JPEG or SVG image")?;
    let size = tree.size().to_int_size();
    check_size(size.width(), size.height())?;
    let mut pixmap = resvg::tiny_skia::Pixmap::new(size.width(), size.height())
        .context("Cannot allocate image")?;
    resvg::render(
        &tree,
        resvg::tiny_skia::Transform::default(),
        &mut pixmap.as_mut(),
    );
    let png = pixmap.encode_png()?;
    Ok(Source {
        pixels: image::load_from_memory(&png)?,
        format: "SVG",
        svg: Some(
            tree.to_string(&resvg::usvg::WriteOptions::default())
                .into_bytes(),
        ),
    })
}

fn check_size(width: u32, height: u32) -> Result<()> {
    ensure!(
        width > 0 && height > 0 && u64::from(width) * u64::from(height) <= MAX_PIXELS,
        "Image must contain at most 16 million pixels"
    );
    Ok(())
}

pub fn encode(source: &Source, format: &str) -> Result<Vec<u8>> {
    let mut bytes = Cursor::new(Vec::new());
    match format {
        "png" => source.pixels.write_to(&mut bytes, ImageFormat::Png)?,
        "jpg" => {
            let mut rgb = source.pixels.to_rgb8();
            for (out, pixel) in rgb.pixels_mut().zip(source.pixels.to_rgba8().pixels()) {
                let alpha = u32::from(pixel[3]);
                for c in 0..3 {
                    out[c] = u8::try_from(
                        (u32::from(pixel[c]) * alpha + 255 * (255 - alpha) + 127) / 255,
                    )
                    .unwrap_or(u8::MAX);
                }
            }
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 92)
                .encode_image(&DynamicImage::ImageRgb8(rgb))?;
        }
        "svg" => {
            if let Some(svg) = &source.svg {
                return Ok(svg.clone());
            }
            let png = STANDARD.encode(encode(source, "png")?);
            return Ok(format!(r#"<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{}" height="{}" viewBox="0 0 {} {}"><image width="100%" height="100%" xlink:href="data:image/png;base64,{}"/></svg>"#, source.pixels.width(), source.pixels.height(), source.pixels.width(), source.pixels.height(), png).into_bytes());
        }
        _ => bail!("Unsupported output format"),
    }
    Ok(bytes.into_inner())
}

fn qr_code(link: &str) -> Result<qrcode::QrCode> {
    let link = link.trim();
    ensure!(!link.is_empty(), "Enter a link first");
    ensure!(
        !link.chars().any(char::is_control),
        "Link contains control characters"
    );
    qrcode::QrCode::new(link.as_bytes()).context("Link is too long for a QR code")
}
pub fn qr(link: &str) -> Result<Vec<u8>> {
    Ok(qr_code(link)?
        .render::<qrcode::render::svg::Color<'_>>()
        .min_dimensions(320, 320)
        .quiet_zone(true)
        .build()
        .into_bytes())
}
pub fn qr_source(link: &str) -> Result<Source> {
    let code = qr_code(link)?;
    let width = code.width();
    let scale = 320_usize.div_ceil(width + 8);
    let side = u32::try_from((width + 8) * scale)?;
    let coordinate = |module: usize, offset: usize| u32::try_from((module + 4) * scale + offset);
    let mut pixels = image::GrayImage::from_pixel(side, side, image::Luma([255]));
    for y in 0..width {
        for x in 0..width {
            if code[(x, y)] == qrcode::Color::Dark {
                for dy in 0..scale {
                    for dx in 0..scale {
                        pixels.put_pixel(coordinate(x, dx)?, coordinate(y, dy)?, image::Luma([0]));
                    }
                }
            }
        }
    }
    Ok(Source {
        pixels: DynamicImage::ImageLuma8(pixels),
        format: "PNG",
        svg: None,
    })
}

const SCAN_SIDE: u32 = 480;
const SCAN_MAX_FACTOR: u32 = 4;

pub fn scan_qr(source: &Source) -> Vec<String> {
    let flat = flatten_on_white(&source.pixels);
    let codes = read_either_polarity(&flat);
    if !codes.is_empty() {
        return codes;
    }
    let side = flat.width().min(flat.height());
    if side == 0 || side >= SCAN_SIDE {
        return codes;
    }
    let factor = SCAN_SIDE.div_ceil(side).min(SCAN_MAX_FACTOR);
    let enlarged = image::imageops::resize(
        &flat,
        flat.width() * factor,
        flat.height() * factor,
        image::imageops::FilterType::Nearest,
    );
    read_either_polarity(&enlarged)
}

fn flatten_on_white(pixels: &DynamicImage) -> image::GrayImage {
    let rgba = pixels.to_rgba8();
    image::GrayImage::from_fn(rgba.width(), rgba.height(), |x, y| {
        let [red, green, blue, alpha] = rgba.get_pixel(x, y).0;
        let luma = (u32::from(red) * 299 + u32::from(green) * 587 + u32::from(blue) * 114) / 1000;
        let alpha = u32::from(alpha);
        let blended = (luma * alpha + 255 * (255 - alpha) + 127) / 255;
        image::Luma([u8::try_from(blended).unwrap_or(u8::MAX)])
    })
}

fn read_either_polarity(image: &image::GrayImage) -> Vec<String> {
    let codes = read_codes(image, false);
    if codes.is_empty() {
        read_codes(image, true)
    } else {
        codes
    }
}

fn read_codes(image: &image::GrayImage, invert: bool) -> Vec<String> {
    let width = image.width() as usize;
    let mut prepared =
        rqrr::PreparedImage::prepare_from_greyscale(width, image.height() as usize, |x, y| {
            let value = image.as_raw()[y * width + x];
            if invert {
                u8::MAX - value
            } else {
                value
            }
        });
    let mut texts: Vec<String> = Vec::new();
    for grid in prepared.detect_grids() {
        let mut bytes = Vec::new();
        if grid.decode_to(&mut bytes).is_ok() {
            let text = String::from_utf8_lossy(&bytes).into_owned();
            if !texts.contains(&text) {
                texts.push(text);
            }
        }
    }
    texts
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn direct_qr_pixels_match_svg_rendering_without_font_discovery() {
        let direct = qr_source("https://example.com/notch").unwrap();
        let svg = decode(&qr("https://example.com/notch").unwrap()).unwrap();
        assert_eq!(direct.pixels.to_luma8(), svg.pixels.to_luma8());
    }
    #[test]
    fn formats_and_alpha_roundtrip() {
        let source = Source {
            pixels: DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
                2,
                3,
                image::Rgba([255, 0, 0, 0]),
            )),
            format: "PNG",
            svg: None,
        };
        for (format, detected) in [("png", "PNG"), ("jpg", "JPG"), ("svg", "SVG")] {
            let decoded = decode(&encode(&source, format).unwrap()).unwrap();
            assert_eq!(decoded.format, detected);
            assert_eq!((decoded.pixels.width(), decoded.pixels.height()), (2, 3));
            if format == "jpg" {
                assert!(decoded.pixels.to_rgb8().get_pixel(0, 0)[1] > 245);
            }
        }
    }
    #[test]
    fn rejects_invalid_and_oversized_images() {
        assert!(decode(b"bad image").is_err());
        assert!(decode(
            br#"<svg xmlns="http://www.w3.org/2000/svg" width="100000" height="100000"/>"#
        )
        .is_err());
        assert!(decode(&vec![0; MAX_BYTES + 1]).is_err());
    }
    #[test]
    fn scans_generated_codes_at_every_size_and_polarity() {
        let link = "https://example.com/scan?from=notch";
        let code = qr_source(link).unwrap();
        assert_eq!(scan_qr(&code), vec![link.to_string()]);
        let small = Source {
            pixels: DynamicImage::ImageLuma8(code.pixels.to_luma8()).thumbnail(110, 110),
            format: "PNG",
            svg: None,
        };
        assert!(small.pixels.width() < SCAN_SIDE);
        assert_eq!(scan_qr(&small), vec![link.to_string()]);
        let mut inverted = code.pixels.to_luma8();
        image::imageops::invert(&mut inverted);
        let dark = Source {
            pixels: DynamicImage::ImageLuma8(inverted),
            format: "PNG",
            svg: None,
        };
        assert_eq!(scan_qr(&dark), vec![link.to_string()]);
    }
    #[test]
    fn scans_a_code_placed_inside_a_larger_screen_area() {
        let link = "WIFI:T:WPA;S:Veronica;P:secret;;";
        let code = qr_source(link).unwrap().pixels.to_luma8();
        let mut screen = image::RgbaImage::from_pixel(900, 600, image::Rgba([40, 44, 52, 255]));
        let tile = DynamicImage::ImageLuma8(code).to_rgba8();
        image::imageops::overlay(&mut screen, &tile, 300, 120);
        let source = Source {
            pixels: DynamicImage::ImageRgba8(screen),
            format: "PNG",
            svg: None,
        };
        assert_eq!(scan_qr(&source), vec![link.to_string()]);
    }
    #[test]
    fn scanning_an_area_without_a_code_finds_nothing() {
        let blank = Source {
            pixels: DynamicImage::ImageRgba8(image::RgbaImage::from_pixel(
                64,
                48,
                image::Rgba([0, 0, 0, 0]),
            )),
            format: "PNG",
            svg: None,
        };
        assert!(scan_qr(&blank).is_empty());
    }
    #[test]
    fn qr_has_quiet_zone_and_renders() {
        assert!(qr("  ").is_err());
        assert!(qr(&"x".repeat(10000)).is_err());
        let svg = qr("https://example.com/a?q=1&b=2").unwrap();
        let source = decode(&svg).unwrap();
        let pixels = source.pixels.to_rgb8();
        assert_eq!(pixels.get_pixel(0, 0).0, [255, 255, 255]);
        assert!(pixels.pixels().any(|pixel| pixel.0 == [0, 0, 0]));
    }
}
