import { z } from "zod"
import { lerNumero } from "@/lib/numero"

// Número digitado em pt-BR (regras em lib/numero.ts): "1.500" é recusado, porque pode ser 1500 ou 1,5
export const decimal = z
  .string()
  .trim()
  .min(1, "Informe o valor.")
  .transform((v, ctx) => {
    const r = lerNumero(v)
    if (r.erro !== undefined) {
      ctx.addIssue({ code: "custom", message: r.erro })
      return z.NEVER
    }
    return r.n
  })

// Peso em kg: a balança mostra "1.850", que aqui é sempre 1,85 kg (o ponto é decimal)
export const pesoKg = decimal.or(z.string().trim().regex(/^\d{1,3}\.\d{3}$/).transform(Number))

export const texto = (max: number) => z.string().trim().max(max)

// Campo de formulário vazio vira undefined
export const opcional = (v: FormDataEntryValue | null) =>
  v == null || String(v).trim() === "" ? undefined : String(v)
