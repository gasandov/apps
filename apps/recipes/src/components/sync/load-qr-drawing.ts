/**
 * Most people never see a QR, so what makes and draws it is loaded only when one is shown.
 * It is alone here because Jest can't run `import()`: tests replace this file.
 */
export const loadQrDrawing = async () => (await import('./qr-drawing')).QrDrawing;
