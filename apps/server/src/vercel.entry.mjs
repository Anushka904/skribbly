// Vercel requires the service entrypoint to exist in the repository at build start.
// The package build generates the self-contained ESM bundle imported here.
export { default } from "../dist/vercel.bundle.mjs";
