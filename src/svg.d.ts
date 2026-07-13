// Allow importing .svg files as raw strings (handled by @jupyterlab/builder).
declare module '*.svg' {
  const value: string;
  export default value;
}
