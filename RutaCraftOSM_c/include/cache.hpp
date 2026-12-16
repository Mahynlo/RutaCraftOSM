#pragma once
#include "json.hpp"
#include "archivos.hpp"
#include <fstream>
#include <string>
#include <system_error>
#include <unordered_map>
#include <vector>

#ifndef _WIN32
#include <unistd.h>
#endif

namespace rutacraft {

using json = nlohmann::json;

class GestorCache {
public:
    // Almacena cache con clave string "(origen_osm, destino_osm)" -> vector de osm_ids
    std::unordered_map<std::string, std::vector<int64_t>> cache;

    static std::string hacer_clave(int64_t u_osm, int64_t v_osm) {
        return "(" + std::to_string(u_osm) + ", " + std::to_string(v_osm) + ")";
    }

    // input: JSON con el caché o ruta (UTF-8) de un archivo de caché
    bool cargar(const std::string& input) {
        if (input.empty()) return false;

        // 1. Intentar interpretar como JSON directo
        try {
            if (agregar(json::parse(input))) return true;
        } catch (...) {
            // No es JSON string directo, intentar como ruta de archivo
        }

        // 2. Intentar leer desde archivo
        std::ifstream file(ruta_utf8(input));  // input es UTF-8
        if (!file.is_open()) return false;
        try {
            return agregar(json::parse(file));
        } catch (...) {
            return false;
        }
    }

    // Escribe en un archivo temporal y luego lo renombra: si el proceso se interrumpe, o si dos
    // procesos guardan el mismo caché a la vez, el archivo queda completo (el de uno u otro), nunca a medias.
    bool guardar(const std::string& path) const {
        const fs::path destino = ruta_utf8(path);   // path es UTF-8
        fs::path temporal = destino;
        temporal += ".tmp-" + std::to_string(id_proceso());
        {
            std::ofstream file(temporal, std::ios::binary | std::ios::trunc);
            if (!file.is_open()) return false;
            file << a_json().dump(2);
            file.close();
            if (!file) {
                std::error_code ec;
                fs::remove(temporal, ec);
                return false;
            }
        }
        std::error_code ec;
        fs::rename(temporal, destino, ec);  // Reemplaza el destino si existe
        if (ec) {
            fs::remove(temporal, ec);
            return false;
        }
        return true;
    }

    json a_json() const {
        json j = json::object();
        for (const auto& [k, v] : cache) {
            std::vector<std::string> ruta_str;
            ruta_str.reserve(v.size());
            for (int64_t id : v) ruta_str.push_back(std::to_string(id));
            j[k] = ruta_str;
        }
        return j;
    }

private:
    // Agrega los tramos de un objeto JSON {"(u, v)": ["id", ...]}; false si no es un objeto
    bool agregar(const json& data) {
        if (!data.is_object()) return false;
        for (auto it = data.begin(); it != data.end(); ++it) {
            std::vector<int64_t> ruta;
            for (const auto& item : it.value()) {
                if (item.is_string()) {
                    ruta.push_back(std::stoll(item.get<std::string>()));
                } else if (item.is_number()) {
                    ruta.push_back(item.get<int64_t>());
                }
            }
            cache[it.key()] = std::move(ruta);
        }
        return true;
    }

    static long long id_proceso() {
#ifdef _WIN32
        return static_cast<long long>(GetCurrentProcessId());
#else
        return static_cast<long long>(getpid());
#endif
    }
};

} // namespace rutacraft
