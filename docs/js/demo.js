// Demo de RutaCraftOSM en el navegador: motor WebAssembly en un Web Worker y generador de grafos.
// La biblioteca (docs/demo/lib) es una copia de ruta-craft-osm/dist/esm (npm run demo:web).
import { crearMotorWeb, descargarGrafo, generarGrafo } from "../demo/lib/web/index.js";
import { RecorridoGps, iconoGiro } from "./recorrido.js";

// Grafo precargado: ciudad de Hermosillo, Sonora (lo genera `ruta-craft-osm generar`, ver docs/README.md)
const GRAFO_URL = "demo/grafo_hermosillo.bin";
const NOMBRE_GRAFO = "Ciudad de Hermosillo, Sonora";
const CENTRO = [29.0892, -110.9613];
// Ruta de lectura de 25 paradas en una colonia (escenario del benchmark, datos/benchmark_escenarios.json)
const RUTA_EJEMPLO = [
    [29.08315, -110.964441], [29.09322, -110.973919], [29.088927, -110.970808], [29.091425, -110.96538],
    [29.082502, -110.977546], [29.094372, -110.971076], [29.093196, -110.977966], [29.088126, -110.966455],
    [29.08466, -110.962876], [29.095423, -110.977511], [29.081407, -110.969337], [29.096026, -110.971901],
    [29.084466, -110.971246], [29.081465, -110.974453], [29.088006, -110.970067], [29.084729, -110.974306],
    [29.0845, -110.970646], [29.085637, -110.977656], [29.094401, -110.969097], [29.091277, -110.975025],
    [29.096881, -110.964241], [29.082934, -110.972677], [29.092544, -110.966621], [29.095983, -110.971246],
    [29.094281, -110.967275],
];
// Para no saturar Overpass ni el navegador: zonas de hasta ~0.25° x 0.25° (~25 km de lado)
const LADO_MAXIMO_GRADOS = 0.25;

const $ = (id) => document.getElementById(id);
const fmt = (x, d = 0) => x.toLocaleString("es-MX", { minimumFractionDigits: d, maximumFractionDigits: d });
const esMovil = () => window.matchMedia("(max-width: 760px)").matches;

const mapa = L.map("mapa", { zoomControl: true }).setView(CENTRO, 13);
L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; colaboradores de <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(mapa);

const capaParadas = L.layerGroup().addTo(mapa);
const capaRuta = L.layerGroup().addTo(mapa);
let paradas = [];
let motor = null;
let grafoActual = null;
let ocupado = false;

// Resalta en la lista la instrucción en curso del recorrido y la mantiene visible
const recorrido = new RecorridoGps(mapa, (k) => {
    for (const li of $("instrucciones").children) {
        const i = Number(li.dataset.indice);
        li.classList.toggle("activa", i === k);
        li.classList.toggle("hecha", k >= 0 && i < k);
    }
    const activa = $("instrucciones").children[k];
    // En móvil no se desplaza el panel: el usuario está viendo el mapa
    if (activa && recorrido.corriendo && !esMovil()) activa.scrollIntoView({ block: "nearest", behavior: "smooth" });
});

function estado(texto, tipo = "cargando") {
    const icono = { cargando: "fa-spinner fa-spin", ok: "fa-circle-check", error: "fa-triangle-exclamation" }[tipo];
    $("estado").className = `estado ${tipo === "cargando" ? "" : tipo}`;
    $("estado").innerHTML = `<i class="fa-solid ${icono}"></i><span></span>`;
    $("estado").querySelector("span").textContent = texto;
}

function actualizarBotones() {
    const listo = motor !== null && !ocupado;
    $("calcular").disabled = !listo || paradas.length < 2;
    $("ejemplo").disabled = !listo;
    $("generar").disabled = !listo;
    $("descargar").disabled = !grafoActual || ocupado;
    $("pista").hidden = !motor || paradas.length > 0;
}

function dibujarParadas(orden = null) {
    capaParadas.clearLayers();
    const lista = $("paradas");
    lista.innerHTML = "";
    paradas.forEach(([lat, lon], i) => {
        const visita = orden ? orden.indexOf(i) : i;
        const icono = L.divIcon({
            className: "",
            html: `<div class="numero-parada ${i === 0 ? "inicio" : ""}">${visita + 1}</div>`,
            iconSize: [24, 24],
            iconAnchor: [12, 12],
        });
        L.marker([lat, lon], { icon: icono, keyboard: false }).addTo(capaParadas);
        const li = document.createElement("li");
        li.innerHTML = `<span class="chip ${i === 0 ? "inicio" : ""}"></span><span class="coords"></span><span class="nota"></span>`;
        li.children[0].textContent = String(visita + 1);
        li.children[1].textContent = `${lat.toFixed(5)}, ${lon.toFixed(5)}`;
        li.children[2].textContent = i === 0 ? "inicio" : "";
        const quitar = document.createElement("button");
        quitar.innerHTML = '<i class="fa-solid fa-xmark"></i>';
        quitar.title = "Quitar parada";
        quitar.setAttribute("aria-label", `Quitar la parada ${i + 1}`);
        quitar.onclick = () => { paradas.splice(i, 1); limpiarRuta(); dibujarParadas(); };
        li.appendChild(quitar);
        lista.appendChild(li);
    });
    $("sin-paradas").style.display = paradas.length ? "none" : "";
    actualizarBotones();
}

function limpiarRuta() {
    recorrido.quitar();
    capaRuta.clearLayers();
    for (const id of ["m-distancia", "m-tiempo", "m-puntos", "m-ahorro"]) $(id).textContent = "–";
    $("instrucciones").innerHTML = "";
    $("sin-instrucciones").style.display = "";
}

async function calcular() {
    if (paradas.length < 2) return;
    ocupado = true;
    actualizarBotones();
    estado("Calculando la ruta…");
    const opciones = { optimizar: $("optimizar").checked, regresarAlInicio: $("regresar").checked };
    try {
        const inicio = performance.now();
        const r = await motor.calcular(paradas, opciones);
        const ms = performance.now() - inicio;

        capaRuta.clearLayers();
        const linea = L.polyline(r.ruta, { color: "#06b6d4", weight: 5, opacity: 0.85 }).addTo(capaRuta);
        mapa.fitBounds(linea.getBounds(), { padding: [40, 40], maxZoom: 17 });
        dibujarParadas(r.orden ? r.orden.slice(0, paradas.length) : null);

        $("m-distancia").textContent = r.distancia_total_km >= 1 ? `${fmt(r.distancia_total_km, 2)} km` : `${fmt(r.distancia_total_m)} m`;
        $("m-tiempo").textContent = `${fmt(ms, ms < 10 ? 1 : 0)} ms`;
        $("m-puntos").textContent = fmt(r.ruta.length);
        const opt = r.optimizacion;
        $("m-ahorro").textContent = opt && opt.distancia_original_m > 0
            ? `${fmt(100 * (1 - opt.distancia_optimizada_m / opt.distancia_original_m))}%` : "–";

        const lista = $("instrucciones");
        lista.innerHTML = "";
        r.instrucciones.forEach((i, indice) => {
            const li = document.createElement("li");
            li.dataset.indice = String(indice);
            li.tabIndex = 0;
            li.title = "Llevar el recorrido a este paso";
            li.onclick = () => recorrido.irA(indice);
            li.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); recorrido.irA(indice); } };
            const sinNombre = i.calle === "desconocida";
            const enlace = i.accion.startsWith("Sigue recto") ? "por" : "en";
            li.innerHTML = `<span class="giro" aria-hidden="true"><i class="fa-solid"></i></span>` +
                `<div><div class="accion"></div><div class="dist"></div></div>`;
            li.querySelector("i").className = `fa-solid ${iconoGiro(i.accion)}`;
            li.querySelector(".accion").textContent = sinNombre ? i.accion : `${i.accion} ${enlace} ${i.calle}`;
            li.querySelector(".dist").textContent = `${fmt(i.distancia_m)} m${sinNombre ? " · calle sin nombre" : ""}`;
            lista.appendChild(li);
        });
        recorrido.cargar(r);
        $("sin-instrucciones").style.display = r.instrucciones.length ? "none" : "";
        estado(`Ruta calculada en el navegador en ${fmt(ms, 1)} ms (incluye el viaje al Worker).`, "ok");
        if (esMovil()) $("tarjeta-resultado").scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (e) {
        estado(e.codigo === "SIN_RUTA"
            ? "No hay camino entre alguna de las paradas en este grafo (¿están fuera de la zona del grafo?)."
            : e.message.replace(/^❌ /, ""), "error");
    } finally {
        ocupado = false;
        actualizarBotones();
    }
}

function mostrarGrafo(info, origen) {
    $("info-grafo").textContent = `${origen}: ${fmt(info.nodos)} nodos, ${fmt(info.aristas)} aristas` +
        `${info.dirigido ? ", respeta los sentidos" : ""}.`;
}

async function generarDeLaVista() {
    const b = mapa.getBounds();
    const caja = { sur: b.getSouth(), oeste: b.getWest(), norte: b.getNorth(), este: b.getEast() };
    if (caja.norte - caja.sur > LADO_MAXIMO_GRADOS || caja.este - caja.oeste > LADO_MAXIMO_GRADOS) {
        estado("La zona visible es muy grande para la demo: acerca el mapa (máximo ~25 km de lado).", "error");
        return;
    }
    ocupado = true;
    actualizarBotones();
    try {
        const inicio = performance.now();
        const r = await generarGrafo({
            caja,
            respetarSentido: $("sentidos").checked,
            alProgresar: (m) => estado(m),
        });
        estado("Cargando el grafo en el motor…");
        const info = await motor.cambiarGrafo(r.bytes);
        grafoActual = r.bytes;
        mostrarGrafo(info, "Grafo generado de la vista");
        paradas = [];
        limpiarRuta();
        dibujarParadas();
        estado(`Grafo generado en ${fmt((performance.now() - inicio) / 1000, 1)} s con datos de OpenStreetMap. ` +
            "Agrega paradas dentro de la zona.", "ok");
    } catch (e) {
        estado(`No se pudo generar el grafo: ${e.message.replace(/^❌ /, "")}`, "error");
    } finally {
        ocupado = false;
        actualizarBotones();
    }
}

function descargarActual() {
    const url = URL.createObjectURL(new Blob([grafoActual], { type: "application/octet-stream" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: "grafo.bin" });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

mapa.on("click", (ev) => {
    if (ocupado || recorrido.corriendo) return;
    paradas.push([Number(ev.latlng.lat.toFixed(6)), Number(ev.latlng.lng.toFixed(6))]);
    limpiarRuta();
    dibujarParadas();
});
$("calcular").onclick = calcular;
$("limpiar").onclick = () => { paradas = []; limpiarRuta(); dibujarParadas(); };
$("ejemplo").onclick = () => {
    paradas = RUTA_EJEMPLO.map((p) => [...p]);
    $("optimizar").checked = true;
    dibujarParadas();
    calcular();
};
$("generar").onclick = generarDeLaVista;
$("descargar").onclick = descargarActual;

(async () => {
    dibujarParadas();
    try {
        const inicio = performance.now();
        grafoActual = await descargarGrafo(GRAFO_URL);
        motor = await crearMotorWeb({ grafo: grafoActual });
        mostrarGrafo(motor.info, NOMBRE_GRAFO);
        estado(`Motor listo en ${fmt(performance.now() - inicio)} ms ` +
            `(módulo WebAssembly + grafo de ${fmt(grafoActual.byteLength / 1e6, 1)} MB).`, "ok");
    } catch (e) {
        estado(`No se pudo iniciar el motor: ${e.message.replace(/^❌ /, "")}`, "error");
    }
    actualizarBotones();
})();
