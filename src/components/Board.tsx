import { Chess, type Square } from 'chess.js'
import { useState } from 'react'
import { Chessboard } from 'react-chessboard'

export interface BoardArrow {
  from: string
  to: string
}

interface Props {
  fen: string
  orientation: 'white' | 'black'
  /** Return true to accept the move (the parent then updates `fen`). */
  onMove?: (move: { from: string; to: string; promotion?: string; san: string; uci: string }) => boolean
  arrows?: BoardArrow[]
  highlight?: string[] // black outline
  hint?: string[] // green outline
  wrong?: string[] // red: a wrong move landed here
  disabled?: boolean
  id?: string
}

/** Black-and-white board. Drag or click-click to move; promotions auto-queen. */
export function Board({ fen, orientation, onMove, arrows = [], highlight = [], hint = [], wrong = [], disabled, id = 'board' }: Props) {
  const [selected, setSelected] = useState<string | null>(null)

  function tryMove(from: string, to: string): boolean {
    if (!onMove || disabled) return false
    const c = new Chess(fen)
    let m
    try {
      m = c.move({ from, to, promotion: 'q' })
    } catch {
      return false
    }
    if (!m) return false
    setSelected(null)
    return onMove({ from, to, promotion: m.promotion, san: m.san, uci: from + to + (m.promotion ?? '') })
  }

  const squareStyles: Record<string, React.CSSProperties> = {}
  for (const s of highlight) squareStyles[s] = { boxShadow: 'inset 0 0 0 4px #000' }
  for (const s of hint) squareStyles[s] = { boxShadow: 'inset 0 0 0 5px #16a34a', backgroundColor: 'rgba(22,163,74,0.35)' }
  for (const s of wrong) squareStyles[s] = { boxShadow: 'inset 0 0 0 5px #dc2626', backgroundColor: 'rgba(220,38,38,0.4)' }
  if (selected) {
    squareStyles[selected] = { boxShadow: 'inset 0 0 0 4px #000' }
    const c = new Chess(fen)
    for (const m of c.moves({ square: selected as Square, verbose: true })) {
      squareStyles[m.to] = { ...squareStyles[m.to], background: 'radial-gradient(circle, rgba(0,0,0,.45) 18%, transparent 20%)' }
    }
  }

  return (
    <div className="board">
      <Chessboard
        options={{
          id,
          position: fen,
          boardOrientation: orientation,
          allowDragging: !!onMove && !disabled,
          showAnimations: true,
          animationDurationInMs: 150,
          darkSquareStyle: { backgroundColor: '#8f8f8f' },
          lightSquareStyle: { backgroundColor: '#f2f2f2' },
          darkSquareNotationStyle: { color: '#f2f2f2' },
          lightSquareNotationStyle: { color: '#555' },
          squareStyles,
          arrows: arrows.map((a) => ({ startSquare: a.from, endSquare: a.to, color: '#000' })),
          allowDrawingArrows: true,
          onPieceDrop: ({ sourceSquare, targetSquare }) => (targetSquare ? tryMove(sourceSquare, targetSquare) : false),
          onSquareClick: ({ square, piece }) => {
            if (!onMove || disabled) return
            const turn = new Chess(fen).turn()
            if (selected && selected !== square && tryMove(selected, square)) return
            if (piece && piece.pieceType[0] === turn) setSelected(square)
            else setSelected(null)
          },
        }}
      />
    </div>
  )
}
