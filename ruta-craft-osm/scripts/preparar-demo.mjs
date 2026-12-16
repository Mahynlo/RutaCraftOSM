// Copia el build para navegador (dist/esm) a docs/demo/lib, para la demo de docs/demo.html en GitHub
// Pages. Correr después de `npm run build` (con el motor WebAssembly).
//
// El grafo precargado (docs/demo/grafo_hermosillo.bin) está versionado y no lo toca este script.
// Para regenerarlo:
//     node ruta-craft-osm/dist/cli.js generar --caja 28.97,-111.10,29.21,-110.86 --salida docs/demo/grafo_hermosillo.bin
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const paquete = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const esm = path.join(paquete, "dist", "esm");
const destino = path.join(paquete, "..", "docs", "demo");

if (!fs.existsSync(path.join(esm, "wasm", "motor.wasm"))) {
    console.error("❌ Falta dist/esm/wasm/motor.wasm: compila el motor (npm run build:wasm) y luego npm run build");
    process.exit(1);
}
fs.rmSync(path.join(destino, "lib"), { recursive: true, force: true });
for (const carpeta of ["comun", "generador", "web", "wasm"]) {
    fs.cpSync(path.join(esm, carpeta), path.join(destino, "lib", carpeta), {
        recursive: true,
        filter: (f) => !f.endsWith(".d.ts") && !f.endsWith(".d.mts"),
    });
}
fs.copyFileSync(path.join(esm, "package.json"), path.join(destino, "lib", "package.json"));
console.log(`✅ Demo lista en ${path.relative(process.cwd(), destino)}`);
