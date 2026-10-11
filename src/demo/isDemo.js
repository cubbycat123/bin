// True only in the website's demo build (vite --mode demo). A build-time
// constant, so the server-backed app carries none of the demo's code.
export const IS_DEMO = import.meta.env.MODE === 'demo'
