import { useRef } from 'react'
import PuzzleWorkshop from '../../components/puzzle-workshop/PuzzleWorkshop'
import { useAnalytics } from '../../context/AnalyticsContext'
import { createSessionId, createEventLogger } from '../../utils/gameplayLogger'
import { useGameSession } from '../../hooks/useGameSession'

// Puzzle Pals ("Workshop"): the screen lives in components/puzzle-workshop. This wrapper keeps the existing
// analytics events and the finished-game report to Pao.
export default function PuzzlePiecesGame({ onExit, patientId = 'alvrin', exerciseId = 'puzzle-pieces', domain = 'Cognitive', setId = 'animals', level = 'easy', preview = false }) {
  const gameSession = useGameSession({ gameName: 'Puzzle Pals' })
  const { submitEventBatch } = useAnalytics()
  const loggerRef = useRef(null)
  if (!loggerRef.current) loggerRef.current = createEventLogger({ patientId, exerciseId, sessionId: createSessionId(), domain, onFlush: submitEventBatch })

  return (
    <PuzzleWorkshop
      setId={setId}
      level={level}
      preview={preview}
      onExit={onExit}
      onEvent={(type, data) => loggerRef.current?.log(type, data)}
      onFinish={(r) => gameSession.finish(r)}
    />
  )
}
