use std::time::Duration;

use serde_json::{json, Value};
use veronica_sdk::Context;
use veronica_system::metrics::Pulse;

pub(crate) const CPU: &str = "cpu";
pub(crate) const MEMORY: &str = "memory";
const POLL: Duration = Duration::from_secs(3);

pub(crate) fn cards(pulse: &Pulse) -> [(&'static str, Value); 2] {
    let cpu = f64::from(pulse.cpu_percent).clamp(0.0, 100.0);
    let memory = pulse.memory.used_percent().clamp(0.0, 100.0);
    [
        (CPU, json!({ "label": "CPU", "value": cpu / 100.0 })),
        (
            MEMORY,
            json!({ "label": "Memory", "value": memory / 100.0 }),
        ),
    ]
}

pub(crate) async fn publish(context: Context) {
    let mut last: [Option<Value>; 2] = [None, None];
    loop {
        if let Ok(pulse) = crate::sampler::pulse().await {
            let host = context.host();
            for ((surface, state), previous) in cards(&pulse).into_iter().zip(&mut last) {
                if previous.as_ref() == Some(&state) {
                    continue;
                }
                if let Err(error) = host.surface_update(surface, state.clone()).await {
                    tracing::debug!("surface update refused: {}", error.message);
                }
                *previous = Some(state);
            }
        }
        tokio::time::sleep(POLL).await;
    }
}

#[cfg(test)]
mod tests {
    use veronica_system::metrics::Pulse;

    use super::cards;

    #[test]
    fn the_cards_carry_cpu_and_memory_as_fractions() {
        let mut pulse = Pulse {
            cpu_percent: 25.0,
            ..Pulse::default()
        };
        pulse.memory.total_bytes = 8;
        pulse.memory.used_bytes = 6;
        let [cpu, memory] = cards(&pulse);
        assert_eq!(cpu.1["value"], 0.25);
        assert_eq!(memory.1["value"], 0.75);
        assert_eq!(memory.1["label"], "Memory");
    }
}
