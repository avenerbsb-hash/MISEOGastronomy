import { FormAcao, BotaoEnviar } from "@/components/form-acao"
import { Campo, Entrada } from "@/components/campos"
import { trocarSenha } from "@/app/(app)/actions"

export function FormSenha() {
  return (
    <FormAcao acao={trocarSenha} limparAoSalvar={false}>
      <Campo rotulo="Nova senha" dica="Mínimo de 8 caracteres.">
        <Entrada name="senha" type="password" required minLength={8} autoComplete="new-password" className="h-11" />
      </Campo>
      <Campo rotulo="Repita a nova senha">
        <Entrada name="repetir" type="password" required minLength={8} autoComplete="new-password" className="h-11" />
      </Campo>
      <BotaoEnviar className="h-11 w-full">Salvar nova senha</BotaoEnviar>
    </FormAcao>
  )
}
