// Marca do MISEO (manual de identidade v. 1.0). Os traçados são os do arquivo oficial: não redesenhar nem redigitar o nome.
// Assinatura completa a partir de 120 px de largura; abaixo disso, só o símbolo. Reserve em volta metade da altura do símbolo.
const PECAS = (
  <>
    <path d="M0 100 L56 0 L87 0 L94 12 L44 100 Z" />
    <path d="M56 100 L113 0 L147 0 L203 100 L157 100 L130 51 L102 100 Z" />
  </>
)

// "negativa" = nome em branco, para fundo azul-marinho
export function LogoMiseo({ negativa, className }: { negativa?: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 603 100" role="img" aria-label="MISEO" className={className}>
      <g fill="#FF6B14" fillRule="evenodd">{PECAS}</g>
      <g transform="translate(235 10)" fill={negativa ? "#FFFFFF" : "#0B1B32"} fillRule="evenodd">
        <path d="M0 80 L0 0 L21 0 L43 35 L65 0 L86 0 L86 80 L65 80 L65 34 L44 66 L42 66 L21 34 L21 80 Z" />
        <path d="M101 0 L122 0 L122 80 L101 80 Z" />
        <path d="M135 71 L144 55 C157 64 180 68 180 58 C180 47 136 54 136 24 C136 -3 176 -9 200 8 L191 24 C178 16 157 13 157 23 C157 33 201 27 201 56 C201 85 159 89 135 71 Z" />
        <path d="M213 0 L274 0 L274 18 L234 18 L234 31 L270 31 L270 48 L234 48 L234 62 L275 62 L275 80 L213 80 Z" />
        <path d="M326 -2 C382 -2 382 82 326 82 C270 82 270 -2 326 -2 Z M326 17 C299 17 299 63 326 63 C353 63 353 17 326 17 Z" />
      </g>
    </svg>
  )
}

export function SimboloMiseo({ className }: { className?: string }) {
  return <svg viewBox="0 0 203 100" role="img" aria-label="MISEO" className={className}><g fill="#FF6B14" fillRule="evenodd">{PECAS}</g></svg>
}
