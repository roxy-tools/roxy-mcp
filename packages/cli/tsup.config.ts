import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/bin.ts"],
  format: ["esm"],
  platform: "node",
  target: "node22",
  dts: true,
  clean: true,
  removeNodeProtocol: false,
  noExternal: ["@roxy/core", "@roxy/catalog"],
  external: ["node:sqlite"],
});
