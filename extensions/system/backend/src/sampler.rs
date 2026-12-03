use std::sync::{Mutex, OnceLock, TryLockError};

use veronica_system::metrics::{Pulse, SystemSnapshot};
use veronica_system::MetricsSampler;

fn shared() -> &'static Mutex<MetricsSampler> {
    static SAMPLER: OnceLock<Mutex<MetricsSampler>> = OnceLock::new();
    SAMPLER.get_or_init(|| Mutex::new(MetricsSampler::new()))
}

async fn read<T: Send + 'static>(reading: fn(&mut MetricsSampler) -> T) -> anyhow::Result<T> {
    tokio::task::spawn_blocking(move || {
        let mut sampler = match shared().try_lock() {
            Ok(sampler) => sampler,
            Err(TryLockError::WouldBlock) => {
                anyhow::bail!("the previous reading is still in progress")
            }
            Err(TryLockError::Poisoned(poisoned)) => poisoned.into_inner(),
        };
        Ok(reading(&mut sampler))
    })
    .await?
}

pub(crate) async fn sample() -> anyhow::Result<SystemSnapshot> {
    read(MetricsSampler::sample).await
}

pub(crate) async fn pulse() -> anyhow::Result<Pulse> {
    read(MetricsSampler::pulse).await
}
