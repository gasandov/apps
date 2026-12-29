// Metro gives an asset's number on phones and in the static export, and expo-font takes either.
declare module '*.woff2' {
  const font: string | number;
  export default font;
}
