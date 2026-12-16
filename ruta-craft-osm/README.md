# ruta-craft-osm

Genera rutas de múltiples puntos por calles reales, **sin conexión**, para Node.js, Electron y el navegador, dentro de una zona específica y sin instalar un servidor de ruteo como OSRM. Lo hace un motor en C++ (A\*, KD-Tree) incluido en el paquete, nativo o compilado a WebAssembly, sobre un grafo de OpenStreetMap de la zona que se elija. Trae como ejemplo el grafo de Mazatán y Villa Pesqueira (Sonora); AguaVP lo usa para sus rutas de lectura de medidores.

- Ruta por calles **más corta en distancia**, distancia total e instrucciones en español por calle (`"Gira a la derecha en Calle Morelos"`).
- Optimización opcional del orden de las paradas.
- Motor persistente para Electron: menos de 1 ms por ruta con el grafo ya cargado.
- Windows x64, Linux x64 y macOS (Intel y Apple Silicon), y navegadores con WebAssembly.
- Generador de grafos incluido: `npx ruta-craft-osm generar --geojson zona.geojson --salida grafo.bin`.

**Alcance actual:** las rutas minimizan distancia. Todavía no estima tiempos (velocidades, tráfico) ni tiene restricciones de giro, y el grafo de ejemplo ignora los sentidos de las calles. No es navegación en tiempo real. Para otra zona se genera un grafo propio (ver [Generar el grafo de tu zona](#generar-el-grafo-de-tu-zona)) y se pasa en la opción `grafo`.

## Instalación

El paquete se publica en [GitHub Releases](https://github.com/Mahynlo/RutaCraftOSM/releases) (incluye los motores de Windows, Linux y macOS y el WebAssembly):

```powershell
npm install https://github.com/Mahynlo/RutaCraftOSM/releases/download/v0.2.0/ruta-craft-osm-0.2.0.tgz
```

También puedes descargar el `.tgz` y usar `"ruta-craft-osm": "file:ruta/al/ruta-craft-osm-0.2.0.tgz"` en `package.json`. Requiere Node.js 18 o superior.

## Uso

### Una ruta

```javascript
const { calcularRuta } = require('ruta-craft-osm');

const { resultado } = await calcularRuta({
  puntos: [
    [29.065639, -110.056448],  // inicio
    [29.062039, -110.059091],
    [29.059486, -110.053973]
  ]
});

console.log(resultado.distancia_total_km, 'km');
for (const paso of resultado.instrucciones) {
  console.log(`${paso.accion} en ${paso.calle} (${paso.distancia_m} m)`);
}
// Distancia entre paradas consecutivas; ruta.slice(t.inicio, t.fin + 1) es su trazo en el mapa
resultado.tramos.forEach((t, k) => console.log(`Parada ${k} → ${k + 1}: ${t.distancia_m} m`));
```

### Motor persistente (recomendado en Electron)

Carga el grafo una sola vez y atiende cada ruta en milisegundos. Créalo en el proceso *main*:

```javascript
const { app, ipcMain } = require('electron');
const path = require('path');
const { crearMotorRutas } = require('ruta-craft-osm');

const motor = crearMotorRutas({
  cachePath: path.join(app.getPath('userData'), 'cache_rutas.json')
});

ipcMain.handle('calcular-ruta', (_evento, puntos) => motor.calcular(puntos));
app.on('before-quit', () => motor.cerrar());  // guarda el caché
```

### Optimizar el orden de las paradas

```javascript
const ruta = await motor.calcular(puntos, { optimizar: true, regresarAlInicio: true });

ruta.orden;          // índices de `puntos` en el orden de visita, p. ej. [0, 3, 1, 2, 0]
ruta.optimizacion;   // { distancia_original_m, distancia_optimizada_m, metodo: "exacto" | "heuristico" }
```

La primera parada siempre es el inicio. `regresarAlInicio` termina donde se empezó; `fijarFinal` mantiene la última parada al final (no se pueden combinar). Con hasta 9 paradas el orden es el óptimo exacto; con más se usa una heurística (vecino más cercano + 2-opt + Or-opt).

### Errores

Todas las promesas se rechazan con `ErrorRutaCraft`, que trae un `codigo` estable:

| `codigo` | Cuándo |
| :--- | :--- |
| `ENTRADA_INVALIDA` | Puntos fuera de rango, no numéricos u opciones incompatibles |
| `GRAFO_INVALIDO` | El grafo no existe o el archivo está dañado |
| `SIN_RUTA` | Algún tramo entre paradas no tiene camino posible |
| `FUERA_DE_ZONA` | Una parada está más lejos del grafo que `maxAjusteM` (p. ej. una coordenada mal capturada) |
| `TIMEOUT` | Se superó `timeoutMs` (por defecto 30 s) |
| `PLATAFORMA_NO_SOPORTADA` | El paquete no incluye el motor para este sistema |
| `MOTOR_NO_DISPONIBLE` | El motor no pudo ejecutarse o terminó inesperadamente |
| `INTERNO` | Error inesperado del motor |

```javascript
const { ErrorRutaCraft } = require('ruta-craft-osm');

try {
  await motor.calcular(puntos);
} catch (e) {
  if (e instanceof ErrorRutaCraft && e.codigo === 'SIN_RUTA') {
    // mostrar "no hay camino entre estas paradas"
  }
}
```

## Opciones

| Opción | `calcularRuta()` | `crearMotorRutas()` | Descripción |
| :--- | :---: | :---: | :--- |
| `puntos` | ✔ | (en `calcular`) | `[lat, lon][]` |
| `grafo` | ✔ | ✔ | Grafo `.bin` propio. Por defecto, el incluido (`GRAFO_INCLUIDO`). |
| `cachePath` | ✔ | ✔ | Archivo del caché de tramos. Sin él no se escribe ningún archivo. |
| `saveCache` | ✔ | ✔ | `false` para leer el caché sin guardarlo. |
| `timeoutMs` | ✔ | ✔ | Tiempo máximo por cálculo (por defecto 30000). |
| `optimizar`, `regresarAlInicio`, `fijarFinal` | ✔ | (en `calcular`) | Orden de las paradas. |
| `maxAjusteM` | ✔ | (en `calcular`) | Distancia máxima (m) de cada parada a la calle más cercana; más lejos se rechaza con `FUERA_DE_ZONA`. Sin valor no hay límite. El resultado trae `ajuste_m` con la distancia de cada parada. |

## Generar el grafo de tu zona

```powershell
npx ruta-craft-osm generar --geojson zona.geojson --salida grafo.bin       # zona de un GeoJSON
npx ruta-craft-osm generar --caja 28.97,-111.10,29.21,-110.86 --salida grafo.bin   # rectángulo sur,oeste,norte,este
npx ruta-craft-osm generar --geojson zona.geojson --salida grafo.bin --respetar-sentido
npx ruta-craft-osm info grafo.bin
```

Descarga las calles de OpenStreetMap (API Overpass, necesita internet solo en este paso) y escribe el grafo binario. Desde código: `const { bytes } = await generarGrafo({ zona: geojson })`, en Node o en el navegador. Los datos de OpenStreetMap están bajo la licencia ODbL: muestra la atribución «© colaboradores de OpenStreetMap».

## Navegador (WebAssembly)

```javascript
import { crearMotorWeb } from 'ruta-craft-osm/web';

const motor = await crearMotorWeb({ grafo: '/grafos/grafo.bin' });   // URL o Uint8Array
const ruta = await motor.calcular(puntos, { optimizar: true });     // mismo resultado que el motor nativo
await motor.cerrar();
```

El motor corre en un Web Worker (no congela la página). Vite, webpack 5 y esbuild encuentran solos el Worker y `motor.wasm`; si tu configuración los mueve, usa las opciones `wasmUrl` o `crearWorker`. El caché vive en memoria: `exportarCache()` / `importarCache()`. `cargarMotorWasm()` crea el motor en el hilo actual con llamadas síncronas (útil en un Worker propio o en Node).

## Empaquetado con Electron

Los ejecutables no pueden correr dentro de `app.asar`; el paquete usa automáticamente `app.asar.unpacked`. electron-builder desempaqueta el módulo al detectar el ejecutable; para no depender de esa detección:

```yaml
asarUnpack:
  - node_modules/ruta-craft-osm/bin/**
```

## Más información

Documentación completa, formato del grafo, rendimiento medido y referencia de la CLI: [github.com/Mahynlo/RutaCraftOSM](https://github.com/Mahynlo/RutaCraftOSM).

## Licencia

Código bajo la licencia MIT (ver `LICENSE`). Los grafos (el incluido y los que genera `generarGrafo()`) son datos de OpenStreetMap: © colaboradores de OpenStreetMap, licencia [ODbL](https://www.openstreetmap.org/copyright).
