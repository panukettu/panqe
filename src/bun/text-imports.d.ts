/** `import text from "./file.c" with { type: "text" }`: the file's text, inlined by Bun's bundler. */
declare module "*.c" {
  const text: string;
  export default text;
}
