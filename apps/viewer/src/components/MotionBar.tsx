import { ArrowUpRight, Pause, Play, Repeat, Square } from "lucide-react";
import { useLayoutEffect, useReducer } from "react";
import { useMessages } from "../i18n.ts";
import type { MotionPlayer } from "./motion.ts";

export function MotionBar({ player, onGame }: { player: MotionPlayer; onGame?: () => void }) {
  const t = useMessages().editor;
  const [, refresh] = useReducer((n) => n + 1, 0);
  useLayoutEffect(() => {
    player.notify = refresh;
    return () => {
      player.notify = undefined;
    };
  }, [player]);
  const { clip, clips, time, loop, speed, playing, rest } = player.state();
  const active = clips.find((c) => c.id === clip)!;
  const label = playing ? t.pause : t.play;
  const duration = active.duration;
  return (
    <div className="motion-bar" role="group" aria-label={t.animation}>
      <button
        className="motion-play"
        title={label}
        aria-label={label}
        onClick={() => player.change({ playing: !playing })}
      >
        {playing ? <Pause /> : <Play />}
      </button>
      <select
        className="motion-clip"
        aria-label={t.motionAction}
        value={clip}
        onChange={(e) => player.change({ clip: e.target.value, playing: true })}
      >
        {clips.map((c) => (
          <option key={c.id} value={c.id}>
            {c.game ? t[c.game] : c.name}
          </option>
        ))}
      </select>
      {onGame && (
        <button className="motion-game" onClick={onGame} title={t.gameMotion}>
          {t.gameMotion}
          <ArrowUpRight />
        </button>
      )}
      <div className="motion-track">
        <input
          aria-label={t.motionTime}
          type="range"
          min="0"
          max={duration}
          step="any"
          value={time}
          onChange={(e) => player.change({ time: e.target.valueAsNumber, playing: false })}
        />
        <span>
          {time.toFixed(2)} / {duration.toFixed(2)} s
        </span>
      </div>
      <select
        aria-label={t.motionSpeed}
        title={t.motionSpeed}
        value={speed}
        onChange={(e) => player.change({ speed: +e.target.value })}
      >
        {[...new Set([0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, speed])]
          .sort((a, b) => a - b)
          .map((n) => (
            <option key={n} value={n}>
              {n}×
            </option>
          ))}
      </select>
      <button
        title={t.motionLoop}
        aria-label={t.motionLoop}
        aria-pressed={loop}
        onClick={() => player.change({ loop: !loop })}
      >
        <Repeat />
      </button>
      <button
        title={t.restPose}
        aria-label={t.restPose}
        disabled={rest}
        onClick={() => player.change({ reset: true })}
      >
        <Square />
      </button>
    </div>
  );
}
