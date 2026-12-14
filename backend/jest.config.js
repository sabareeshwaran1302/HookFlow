module.exports = {
  preset: "ts-jest",
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  // tests import from ../src, so TypeScript must see both folders
  transform: { "^.+\\.ts$": ["ts-jest", { tsconfig: { module: "CommonJS", esModuleInterop: true, strict: true, target: "ES2022" } }] },
};
