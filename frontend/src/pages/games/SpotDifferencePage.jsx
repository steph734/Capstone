import { useEffect, useState } from "react";
import SpotNight from "../../components/spot-the-difference/SpotNight.jsx";
import bundledScenes from "../../components/spot-the-difference/spotScenes.json";
import { cleanScenes } from "../../components/spot-the-difference/spotNight";
import { useGameSession } from "../../hooks/useGameSession";

// Spot the Differences: loads the picture pairs from the spot_scenes collection (so therapists can add their own)
// and starts a play session. If the list is empty or cannot be loaded, the 6 bundled scenes are used.
const GAME_NAME = "Spot the Difference";

export default function SpotDifferencePage({ onExit, preview = false }) {
  const [scenes, setScenes] = useState(null);
  const gameSession = useGameSession({ gameName: GAME_NAME });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/spot-scenes")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error("bad status"))))
      .then((b) => { if (!cancelled) { const list = cleanScenes(b.scenes); setScenes(list.length ? list : bundledScenes); } })
      .catch(() => { if (!cancelled) setScenes(bundledScenes); });
    return () => { cancelled = true };
  }, []);

  if (!scenes) return null;
  return <SpotNight scenes={scenes} preview={preview} onExit={onExit} onComplete={(result) => gameSession.finish(result)} />;
}
