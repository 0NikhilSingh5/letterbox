// Loaded in <head> before anything paints: picks the theme from the page address
// (?mode=amoled), so the window never flashes the wrong colours while it starts.
document.documentElement.dataset.mode = new URLSearchParams(location.search).get('mode') ?? 'amoled';
