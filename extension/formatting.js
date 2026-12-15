export function money(value) {
    const amount = Number.isFinite(value) ? value : 0;
    return `$${amount.toFixed(2)}`;
}

export function band(value) {
    if (value >= 85) {
        return 'critical';
    }
    if (value >= 60) {
        return 'warning';
    }
    return 'good';
}

export function countdown(seconds) {
    if (!Number.isFinite(seconds) || seconds <= 0) {
        return 'now';
    }
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) {
        return `${days}d ${hours}h`;
    }
    if (hours > 0) {
        return `${hours}h ${minutes}m`;
    }
    if (minutes > 0) {
        return `${minutes}m`;
    }
    return `${Math.floor(seconds)}s`;
}
