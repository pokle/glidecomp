/** wrangler compiles an imported .wasm file at deploy time and hands over the
 * module, ready to instantiate. */
declare module "*.wasm" {
  const module: WebAssembly.Module;
  export default module;
}
