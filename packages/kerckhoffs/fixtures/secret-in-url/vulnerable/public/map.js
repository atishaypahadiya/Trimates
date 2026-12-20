// Kerckhoffs fixture. Local only, never deployed.
const script = Object.assign(document.createElement('script'), { src: `https://maps.example/js?key=${import.meta.env.VITE_MAPS_BROWSER_KEY}` });
document.head.append(script);
