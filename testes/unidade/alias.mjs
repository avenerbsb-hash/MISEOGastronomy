// Faz o Node entender os imports "@/..." do projeto (mesmo atalho do tsconfig) e
// importar arquivos .ts sem extensão. Usado só pelos testes em TypeScript: `npm test`.
import { registerHooks } from "node:module"
import { existsSync } from "node:fs"
import { fileURLToPath, pathToFileURL } from "node:url"

const raiz = new URL("../../", import.meta.url)

registerHooks({
  resolve(especificador, contexto, proximo) {
    let esp = especificador
    if (esp.startsWith("@/")) esp = new URL(esp.slice(2), raiz).href
    if ((esp.startsWith("file:") || esp.startsWith(".")) && !/\.[cm]?[jt]sx?$/.test(esp)) {
      const base = esp.startsWith(".") ? new URL(esp, contexto.parentURL) : new URL(esp)
      for (const ext of [".ts", ".tsx", "/index.ts"]) {
        const p = fileURLToPath(base) + ext
        if (existsSync(p)) return proximo(pathToFileURL(p).href, contexto)
      }
    }
    return proximo(esp, contexto)
  },
})
