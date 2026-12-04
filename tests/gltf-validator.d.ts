// The Khronos glTF Validator (npm gltf-validator, a test-only dev dependency) ships without types.
declare module 'gltf-validator' {
  interface Report {
    issues: { numErrors: number; numWarnings: number; numInfos: number; messages: { code: string; message: string; severity: number; pointer?: string }[] };
    info: { totalVertexCount: number; totalTriangleCount: number };
  }
  const validator: {
    version(): string;
    validateBytes(data: Uint8Array, options?: { uri?: string; externalResourceFunction?: (uri: string) => Promise<Uint8Array> }): Promise<Report>;
  };
  export default validator;
}
