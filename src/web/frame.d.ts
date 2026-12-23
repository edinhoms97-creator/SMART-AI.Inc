/** Scripts do iframe de preview, empacotados pelo plugin de vite.config.ts. */
declare module "virtual:preview-frame" {
  export const guard: string;
  export const react: string;
}
declare module "*?raw" {
  const text: string;
  export default text;
}
