// Recorrido tipo GPS sobre una ruta calculada: un vehículo avanza por la polilínea y un aviso muestra
// la próxima maniobra, como un navegador. Lo usa demo.js con los elementos de demo.html.

const VELOCIDAD_BASE_MS = 40 / 3.6;   // 40 km/h, multiplicada por el factor elegido
const DISTANCIA_INMINENTE_M = 40;     // a partir de aquí el aviso se resalta

const $ = (id) => document.getElementById(id);

function distanciaM(a, b) {
    const rad = Math.PI / 180;
    const dLat = (b[0] - a[0]) * rad;
    const dLon = (b[1] - a[1]) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371000 * Math.asin(Math.sqrt(h));
}

// Rumbo de a hacia b en grados (0 = norte, sentido horario)
function rumbo(a, b) {
    const dx = (b[1] - a[1]) * Math.cos(a[0] * Math.PI / 180);
    return Math.atan2(dx, b[0] - a[0]) * 180 / Math.PI;
}

export function formatoDistancia(m) {
    if (m >= 1000) return `${(m / 1000).toFixed(1)} km`;
    if (m >= 100) return `${Math.round(m / 10) * 10} m`;
    return `${Math.max(0, Math.round(m))} m`;
}

// Icono de Font Awesome para cada acción que genera el motor (instrucciones.hpp)
export function iconoGiro(accion) {
    if (accion.startsWith("Da vuelta en U")) return "fa-rotate-left";
    if (accion.startsWith("Sigue recto")) return "fa-arrow-up";
    const izquierda = accion.endsWith("izquierda");
    if (accion.startsWith("Gira ligeramente")) return izquierda ? "fa-arrow-up rot-izq" : "fa-arrow-up rot-der";
    if (accion.startsWith("Gira bruscamente")) return izquierda ? "fa-arrow-left rot-izq" : "fa-arrow-right rot-der";
    return izquierda ? "fa-arrow-left" : "fa-arrow-right";
}

const nombreCalle = (calle) => (calle === "desconocida" ? "calle sin nombre" : calle);

export class RecorridoGps {
    /**
     * @param {L.Map} mapa
     * @param {(k: number) => void} alCambiarInstruccion  índice de la instrucción en curso (-1 al quitar)
     */
    constructor(mapa, alCambiarInstruccion) {
        this.mapa = mapa;
        this.alCambiarInstruccion = alCambiarInstruccion;
        this.factor = Number($("rec-velocidad").value) || 30;
        this.seguir = $("rec-seguir").checked;
        this.resultado = null;
        this.activa = false;      // hay un recorrido empezado (aunque esté en pausa)
        this.corriendo = false;
        this.raf = null;
        this.trazo = L.polyline([], { color: "#0f172a", weight: 6, opacity: 0.55, lineJoin: "round", interactive: false });
        this.marcador = L.marker([0, 0], {
            icon: L.divIcon({
                className: "",
                html: '<div class="vehiculo"><i class="fa-solid fa-location-arrow"></i></div>',
                iconSize: [34, 34],
                iconAnchor: [17, 17],
            }),
            zIndexOffset: 1000,
            interactive: false,
            keyboard: false,
        });

        $("rec-play").onclick = () => this.alternar();
        $("rec-reiniciar").onclick = () => this.reiniciar();
        $("rec-velocidad").onchange = (e) => { this.factor = Number(e.target.value) || 30; };
        $("rec-seguir").onchange = (e) => { this.seguir = e.target.checked; };
        document.addEventListener("visibilitychange", () => { if (document.hidden) this.pausar(); });
    }

    /** Prepara el recorrido de una ruta recién calculada (sin empezarlo) y muestra el reproductor. */
    cargar(resultado) {
        this.quitar();
        const { ruta, instrucciones } = resultado;
        if (ruta.length < 2) return;
        this.resultado = resultado;
        this.acumulada = [0];
        for (let i = 1; i < ruta.length; i++) this.acumulada.push(this.acumulada[i - 1] + distanciaM(ruta[i - 1], ruta[i]));
        this.total = this.acumulada[ruta.length - 1];

        // Las instrucciones son tramos consecutivos de la ruta: su inicio es la suma de las anteriores,
        // escalada a la longitud de la polilínea para absorber el redondeo de cada distancia_m
        const suma = instrucciones.reduce((s, i) => s + i.distancia_m, 0) || 1;
        let acumulado = 0;
        this.inicios = instrucciones.map((i) => {
            const inicio = acumulado;
            acumulado += i.distancia_m * (this.total / suma);
            return inicio;
        });
        this.recorrido = 0;
        $("reproductor").hidden = false;
        this.pintarProgreso();
        this.actualizarBoton();
    }

    /** Quita el vehículo, el aviso y el reproductor (al limpiar o cambiar la ruta). */
    quitar() {
        this.pausar();
        this.activa = false;
        this.resultado = null;
        this.marcador.remove();
        this.trazo.remove();
        $("nav-aviso").hidden = true;
        $("reproductor").hidden = true;
        $("rec-reiniciar").disabled = true;
        this.instActual = -1;
        this.alCambiarInstruccion(-1);
    }

    alternar() {
        if (!this.resultado) return;
        if (!this.activa || this.recorrido >= this.total) {
            this.empezar();
            if (this.seguir) this.mapa.setView(this.resultado.ruta[0], Math.max(this.mapa.getZoom(), 16));
        }
        this.corriendo ? this.pausar() : this.reanudar();
    }

    reiniciar() {
        if (!this.activa) return;
        const corria = this.corriendo;
        this.pausar();
        this.empezar();
        if (this.seguir) this.mapa.setView(this.resultado.ruta[0], Math.max(this.mapa.getZoom(), 16));
        if (corria) this.reanudar();
    }

    /** Lleva el vehículo al inicio de la instrucción i (clic en la lista). */
    irA(i) {
        if (!this.resultado) return;
        if (!this.activa) this.empezar();
        this.recorrido = this.inicios[i] + 0.01;
        this.actualizar();
        this.actualizarBoton();
        this.mapa.setView(this.marcador.getLatLng(), Math.max(this.mapa.getZoom(), 17));
    }

    // --- interno ---

    empezar() {
        this.recorrido = 0;
        this.segmento = 0;
        this.instActual = -1;
        this.trazo.setLatLngs([]).addTo(this.mapa);
        this.marcador.setLatLng(this.resultado.ruta[0]).addTo(this.mapa);
        this.activa = true;
        $("nav-aviso").hidden = false;
        $("rec-reiniciar").disabled = false;
        this.actualizar();
    }

    reanudar() {
        this.corriendo = true;
        this.ultimoFrame = null;
        this.raf = requestAnimationFrame((t) => this.paso(t));
        this.actualizarBoton();
    }

    pausar() {
        this.corriendo = false;
        if (this.raf) cancelAnimationFrame(this.raf);
        this.raf = null;
        this.actualizarBoton();
    }

    paso(ahora) {
        if (!this.corriendo) return;
        // Limita el salto si el navegador se saltó cuadros
        const dt = this.ultimoFrame === null ? 0 : Math.min((ahora - this.ultimoFrame) / 1000, 0.25);
        this.ultimoFrame = ahora;
        this.recorrido = Math.min(this.total, this.recorrido + VELOCIDAD_BASE_MS * this.factor * dt);
        this.actualizar();
        if (this.recorrido >= this.total) {
            this.pausar();
            return;
        }
        this.raf = requestAnimationFrame((t) => this.paso(t));
    }

    // Coloca el vehículo según los metros recorridos y actualiza aviso, lista y progreso
    actualizar() {
        const { ruta } = this.resultado;
        const acumulada = this.acumulada;

        // Segmento actual (normalmente solo avanza; si retrocede se busca desde el inicio)
        if (acumulada[this.segmento] > this.recorrido) this.segmento = 0;
        while (this.segmento < ruta.length - 2 && acumulada[this.segmento + 1] <= this.recorrido) this.segmento++;

        const a = ruta[this.segmento];
        const b = ruta[this.segmento + 1];
        const largo = acumulada[this.segmento + 1] - acumulada[this.segmento];
        const t = largo > 0 ? Math.min(1, (this.recorrido - acumulada[this.segmento]) / largo) : 1;
        const pos = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];

        this.marcador.setLatLng(pos);
        const flecha = this.marcador.getElement()?.querySelector(".vehiculo i");
        // fa-location-arrow apunta al noreste (45°)
        if (flecha && (a[0] !== b[0] || a[1] !== b[1])) flecha.style.transform = `rotate(${rumbo(a, b) - 45}deg)`;
        this.trazo.setLatLngs(ruta.slice(0, this.segmento + 1).concat([pos]));
        if (this.seguir && this.corriendo) this.mapa.panTo(pos, { animate: false });

        // Instrucción en curso: la última cuyo inicio ya se pasó
        let k = 0;
        while (k + 1 < this.inicios.length && this.inicios[k + 1] <= this.recorrido) k++;
        if (k !== this.instActual) {
            this.instActual = k;
            this.alCambiarInstruccion(k);
        }
        this.pintarAviso(k);
        this.pintarProgreso();
    }

    // Tramo entre paradas (resultado.tramos) que contiene el segmento actual de la ruta
    tramoActual() {
        const tramos = this.resultado.tramos ?? [];
        const t = tramos.findIndex((x) => this.segmento < x.fin);
        return t < 0 ? tramos.length - 1 : t;
    }

    pintarAviso(k) {
        const { instrucciones, puntos_gps } = this.resultado;
        const aviso = $("nav-aviso");
        const actual = instrucciones[k];
        const siguiente = instrucciones[k + 1];
        const texto = (id, valor) => { $(id).textContent = valor; };
        aviso.classList.remove("inminente", "llegada");

        if (this.recorrido >= this.total) {
            aviso.classList.add("llegada");
            $("nav-icono").innerHTML = '<i class="fa-solid fa-flag-checkered"></i>';
            texto("nav-dist", "Has llegado");
            texto("nav-accion", "Destino alcanzado");
            texto("nav-calle", `${formatoDistancia(this.total)} recorridos · ${puntos_gps.length} paradas`);
            texto("nav-ahora", "");
            return;
        }

        const ahora = actual ? `Ahora: ${actual.accion.toLowerCase()} por ${nombreCalle(actual.calle)}` : "";
        if (!siguiente) {
            $("nav-icono").innerHTML = '<i class="fa-solid fa-location-dot"></i>';
            texto("nav-dist", formatoDistancia(this.total - this.recorrido));
            texto("nav-accion", "Llegada al destino");
            texto("nav-calle", actual ? `por ${nombreCalle(actual.calle)}` : "");
            texto("nav-ahora", "");
            return;
        }

        const falta = this.inicios[k + 1] - this.recorrido;
        if (falta <= DISTANCIA_INMINENTE_M) aviso.classList.add("inminente");
        $("nav-icono").innerHTML = `<i class="fa-solid ${iconoGiro(siguiente.accion)}"></i>`;
        texto("nav-dist", `En ${formatoDistancia(falta)}`);
        texto("nav-accion", siguiente.accion === "Sigue recto" ? "Continúa recto" : siguiente.accion);
        texto("nav-calle", `en ${nombreCalle(siguiente.calle)}`);
        texto("nav-ahora", ahora);
    }

    pintarProgreso() {
        const pct = this.total > 0 ? (100 * this.recorrido) / this.total : 0;
        $("rec-barra").style.width = `${pct}%`;
        const tramos = this.resultado.tramos ?? [];
        const tramo = this.activa && tramos.length > 1 ? ` · hacia la parada ${this.tramoActual() + 2} de ${tramos.length + 1}` : "";
        $("rec-texto").textContent = `${formatoDistancia(this.recorrido)} de ${formatoDistancia(this.total)}${tramo}`;
    }

    actualizarBoton() {
        let icono = "fa-play";
        let texto = "Iniciar recorrido";
        if (this.corriendo) {
            icono = "fa-pause";
            texto = "Pausar";
        } else if (this.activa && this.recorrido >= this.total) {
            icono = "fa-rotate-right";
            texto = "Repetir";
        } else if (this.activa && this.recorrido > 0) {
            texto = "Continuar";
        }
        const btn = $("rec-play");
        btn.innerHTML = `<i class="fa-solid ${icono}"></i> <span></span>`;
        btn.querySelector("span").textContent = texto;
        btn.title = texto;
    }
}
