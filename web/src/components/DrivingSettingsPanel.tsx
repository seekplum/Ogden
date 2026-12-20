import { DRIVING_LIMITS, type DrivingConfig, type PersistedStateV1 } from "../types/state";

interface DrivingSettingsPanelProps {
  state: PersistedStateV1;
  onUpdateDriving: (patch: Partial<DrivingConfig>) => void;
  onToggleAutoSpeak?: (enabled: boolean) => void;
}

function clampNumber(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function clampSeconds(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Number((Math.round(value * 10) / 10).toFixed(1))));
}

function fmtSeconds(value: number): string {
  return Number(value.toFixed(1)).toString();
}

function clampRate(value: number): number {
  if (!Number.isFinite(value)) return DRIVING_LIMITS.speechRate.min;
  const stepped = Math.round(value / 0.1) * 0.1;
  return Math.min(
    DRIVING_LIMITS.speechRate.max,
    Math.max(DRIVING_LIMITS.speechRate.min, Number(stepped.toFixed(1)))
  );
}

interface SpeechRateSettingProps {
  label: string;
  value: number;
  onChange: (rate: number) => void;
}

function SpeechRateSetting({ label, value, onChange }: SpeechRateSettingProps) {
  return (
    <div className="setting-row column">
      <div className="setting-label-line">
        <span>{label}</span>
        <strong>{value.toFixed(1)}x</strong>
      </div>
      <div className="number-control-row">
        <div className="quick-nums">
          {[0.5, 1.0, 1.5, 2.0, 2.5, 3.0].map((rate) => (
            <button
              key={rate}
              type="button"
              className={`quick-num-btn ${value === rate ? "active" : ""}`}
              onClick={() => onChange(rate)}
            >
              {rate.toFixed(1)}x
            </button>
          ))}
        </div>
        <div className="stepper-box">
          <button
            type="button"
            className="stepper-btn"
            onClick={() => onChange(clampRate(value - 0.1))}
            aria-label={`减慢${label}`}
          >
            −
          </button>
          <input
            type="number"
            min={DRIVING_LIMITS.speechRate.min}
            max={DRIVING_LIMITS.speechRate.max}
            step={0.1}
            value={value}
            onChange={(e) => onChange(clampRate(Number(e.target.value)))}
            onFocus={(e) => e.target.select()}
            aria-label={`自定义${label}`}
          />
          <button
            type="button"
            className="stepper-btn"
            onClick={() => onChange(clampRate(value + 0.1))}
            aria-label={`加快${label}`}
          >
            +
          </button>
        </div>
      </div>
      <input
        type="range"
        min={DRIVING_LIMITS.speechRate.min}
        max={DRIVING_LIMITS.speechRate.max}
        step={0.1}
        value={value}
        onChange={(e) => onChange(clampRate(Number(e.target.value)))}
      />
    </div>
  );
}

interface RepeatControlProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
}

function RepeatControl({ label, value, onChange }: RepeatControlProps) {
  const setValue = (next: number) =>
    onChange(clampNumber(next, DRIVING_LIMITS.wordRepeats.min, DRIVING_LIMITS.wordRepeats.max));
  return (
    <div className="number-control-row">
      <div className="quick-nums">
        {[1, 2, 3, 5].map((n) => (
          <button
            key={n}
            type="button"
            className={`quick-num-btn ${value === n ? "active" : ""}`}
            onClick={() => onChange(n)}
          >
            {n}次
          </button>
        ))}
      </div>
      <div className="stepper-box">
        <button
          type="button"
          className="stepper-btn"
          onClick={() => setValue(value - 1)}
          aria-label={`减少${label}`}
        >
          −
        </button>
        <input
          type="number"
          min={DRIVING_LIMITS.wordRepeats.min}
          max={DRIVING_LIMITS.wordRepeats.max}
          value={value}
          onChange={(e) => setValue(Number(e.target.value))}
          onFocus={(e) => e.target.select()}
          aria-label={`自定义${label}`}
        />
        <button
          type="button"
          className="stepper-btn"
          onClick={() => setValue(value + 1)}
          aria-label={`增加${label}`}
        >
          +
        </button>
      </div>
    </div>
  );
}

interface AdvancedSegmentSettingProps {
  label: string;
  sub?: string;
  enabled: boolean;
  onToggle: (enabled: boolean) => void;
  repeat: number;
  onRepeatChange: (value: number) => void;
}

function AdvancedSegmentSetting({
  label,
  sub,
  enabled,
  onToggle,
  repeat,
  onRepeatChange
}: AdvancedSegmentSettingProps) {
  return (
    <div className="setting-row column">
      <div className="setting-label-line">
        <label className="segment-toggle-label">
          <input type="checkbox" checked={enabled} onChange={(e) => onToggle(e.target.checked)} />
          <span>{label}</span>
        </label>
        <strong>{enabled ? `${repeat} 次` : "已关闭"}</strong>
      </div>
      {sub && <div className="setting-sub">{sub}</div>}
      {enabled && <RepeatControl label={label} value={repeat} onChange={onRepeatChange} />}
    </div>
  );
}

export function DrivingSettingsPanel({
  state,
  onUpdateDriving,
  onToggleAutoSpeak
}: DrivingSettingsPanelProps) {
  const cfg = state.driving;

  return (
    <div className="driving-settings-body">
      {onToggleAutoSpeak && (
        <label className="setting-row">
          <div>
            <div>切词自动读词</div>
            <div className="setting-sub">翻到下一张卡片时自动朗读单词与拼写</div>
          </div>
          <input
            type="checkbox"
            checked={state.autoSpeakOnCard}
            onChange={(e) => onToggleAutoSpeak(e.target.checked)}
          />
        </label>
      )}

      <label className="setting-row">
        <div>
          <div>自动下一个单词</div>
          <div className="setting-sub">单个单词播报完成后自动切换下一词</div>
        </div>
        <input
          type="checkbox"
          checked={cfg.autoNextWord}
          onChange={(e) => onUpdateDriving({ autoNextWord: e.target.checked })}
        />
      </label>

      <label className="setting-row">
        <div>
          <div>进入自动播放自动开始</div>
          <div className="setting-sub">切入播放模式立即自动朗读并推进</div>
        </div>
        <input
          type="checkbox"
          checked={cfg.autoStartOnEnter}
          onChange={(e) => onUpdateDriving({ autoStartOnEnter: e.target.checked })}
        />
      </label>

      <label className="setting-row">
        <div>
          <div>高级配置</div>
          <div className="setting-sub">开启后可独立控制每个朗读项目的开关与重复次数</div>
        </div>
        <input
          type="checkbox"
          checked={cfg.advancedConfig}
          onChange={(e) => onUpdateDriving({ advancedConfig: e.target.checked })}
        />
      </label>

      {cfg.advancedConfig ? (
        <>
          <AdvancedSegmentSetting
            label="朗读英文单词"
            enabled={cfg.speakWord}
            onToggle={(enabled) => onUpdateDriving({ speakWord: enabled })}
            repeat={cfg.wordRepeats}
            onRepeatChange={(value) => onUpdateDriving({ wordRepeats: value })}
          />
          <AdvancedSegmentSetting
            label="拼读字母"
            enabled={cfg.speakSpell}
            onToggle={(enabled) => onUpdateDriving({ speakSpell: enabled })}
            repeat={cfg.spellRepeats}
            onRepeatChange={(value) => onUpdateDriving({ spellRepeats: value })}
          />
          <AdvancedSegmentSetting
            label="朗读中文释义"
            enabled={cfg.speakZh}
            onToggle={(enabled) => onUpdateDriving({ speakZh: enabled })}
            repeat={cfg.zhRepeats}
            onRepeatChange={(value) => onUpdateDriving({ zhRepeats: value })}
          />
          <AdvancedSegmentSetting
            label="朗读核心画面"
            enabled={cfg.speakCore}
            onToggle={(enabled) => onUpdateDriving({ speakCore: enabled })}
            repeat={cfg.coreRepeats}
            onRepeatChange={(value) => onUpdateDriving({ coreRepeats: value })}
          />
          <AdvancedSegmentSetting
            label="朗读英文例句"
            enabled={cfg.speakExample}
            onToggle={(enabled) => onUpdateDriving({ speakExample: enabled })}
            repeat={cfg.exampleRepeats}
            onRepeatChange={(value) => onUpdateDriving({ exampleRepeats: value })}
          />
          <AdvancedSegmentSetting
            label="朗读例句中文"
            enabled={cfg.speakExampleZh}
            onToggle={(enabled) => onUpdateDriving({ speakExampleZh: enabled })}
            repeat={cfg.exampleZhRepeats}
            onRepeatChange={(value) => onUpdateDriving({ exampleZhRepeats: value })}
          />
        </>
      ) : (
        <div className="setting-row column">
          <div className="setting-label-line">
            <span>单词、释义与例句重复次数</span>
            <strong>{cfg.wordRepeats} 次</strong>
          </div>
          <RepeatControl
            label="重复次数"
            value={cfg.wordRepeats}
            onChange={(value) => onUpdateDriving({ wordRepeats: value })}
          />
        </div>
      )}

      <div className="setting-row column">
        <div className="setting-label-line">
          <span>单个单词思考秒数</span>
          <strong>{fmtSeconds(cfg.thinkSeconds)} 秒</strong>
        </div>
        <div className="number-control-row">
          <div className="quick-nums">
            {[0, 0.5, 1, 2, 3, 5].map((sec) => (
              <button
                key={sec}
                type="button"
                className={`quick-num-btn ${cfg.thinkSeconds === sec ? "active" : ""}`}
                onClick={() => onUpdateDriving({ thinkSeconds: sec })}
              >
                {fmtSeconds(sec)}s
              </button>
            ))}
          </div>
          <div className="stepper-box">
            <button
              type="button"
              className="stepper-btn"
              onClick={() =>
                onUpdateDriving({
                  thinkSeconds: clampSeconds(
                    cfg.thinkSeconds - 0.1,
                    DRIVING_LIMITS.thinkSeconds.min,
                    DRIVING_LIMITS.thinkSeconds.max
                  )
                })
              }
              aria-label="减少思考秒数"
            >
              −
            </button>
            <input
              type="number"
              min={DRIVING_LIMITS.thinkSeconds.min}
              max={DRIVING_LIMITS.thinkSeconds.max}
              step={0.1}
              value={cfg.thinkSeconds}
              onChange={(e) =>
                onUpdateDriving({
                  thinkSeconds: clampSeconds(
                    Number(e.target.value),
                    DRIVING_LIMITS.thinkSeconds.min,
                    DRIVING_LIMITS.thinkSeconds.max
                  )
                })
              }
              onFocus={(e) => e.target.select()}
              aria-label="自定义思考秒数"
            />
            <button
              type="button"
              className="stepper-btn"
              onClick={() =>
                onUpdateDriving({
                  thinkSeconds: clampSeconds(
                    cfg.thinkSeconds + 0.1,
                    DRIVING_LIMITS.thinkSeconds.min,
                    DRIVING_LIMITS.thinkSeconds.max
                  )
                })
              }
              aria-label="增加思考秒数"
            >
              +
            </button>
          </div>
        </div>
        <input
          type="range"
          min={DRIVING_LIMITS.thinkSeconds.min}
          max={DRIVING_LIMITS.thinkSeconds.max}
          step={0.1}
          value={cfg.thinkSeconds}
          onChange={(e) =>
            onUpdateDriving({
              thinkSeconds: clampSeconds(
                Number(e.target.value),
                DRIVING_LIMITS.thinkSeconds.min,
                DRIVING_LIMITS.thinkSeconds.max
              )
            })
          }
        />
      </div>

      <div className="setting-row column">
        <div className="setting-label-line">
          <span>切词停顿秒数</span>
          <strong>{fmtSeconds(cfg.revealSeconds)} 秒</strong>
        </div>
        <div className="number-control-row">
          <div className="quick-nums">
            {[0, 0.5, 1, 2, 3, 5].map((sec) => (
              <button
                key={sec}
                type="button"
                className={`quick-num-btn ${cfg.revealSeconds === sec ? "active" : ""}`}
                onClick={() => onUpdateDriving({ revealSeconds: sec })}
              >
                {fmtSeconds(sec)}s
              </button>
            ))}
          </div>
          <div className="stepper-box">
            <button
              type="button"
              className="stepper-btn"
              onClick={() =>
                onUpdateDriving({
                  revealSeconds: clampSeconds(
                    cfg.revealSeconds - 0.1,
                    DRIVING_LIMITS.revealSeconds.min,
                    DRIVING_LIMITS.revealSeconds.max
                  )
                })
              }
              aria-label="减少切词停顿"
            >
              −
            </button>
            <input
              type="number"
              min={DRIVING_LIMITS.revealSeconds.min}
              max={DRIVING_LIMITS.revealSeconds.max}
              step={0.1}
              value={cfg.revealSeconds}
              onChange={(e) =>
                onUpdateDriving({
                  revealSeconds: clampSeconds(
                    Number(e.target.value),
                    DRIVING_LIMITS.revealSeconds.min,
                    DRIVING_LIMITS.revealSeconds.max
                  )
                })
              }
              onFocus={(e) => e.target.select()}
              aria-label="自定义切词停顿秒数"
            />
            <button
              type="button"
              className="stepper-btn"
              onClick={() =>
                onUpdateDriving({
                  revealSeconds: clampSeconds(
                    cfg.revealSeconds + 0.1,
                    DRIVING_LIMITS.revealSeconds.min,
                    DRIVING_LIMITS.revealSeconds.max
                  )
                })
              }
              aria-label="增加切词停顿"
            >
              +
            </button>
          </div>
        </div>
      </div>

      <SpeechRateSetting
        label="英文语速"
        value={cfg.enSpeechRate}
        onChange={(rate) => onUpdateDriving({ enSpeechRate: rate })}
      />
      <SpeechRateSetting
        label="中文语速"
        value={cfg.zhSpeechRate}
        onChange={(rate) => onUpdateDriving({ zhSpeechRate: rate })}
      />

      {!cfg.advancedConfig && (
        <>
          <label className="setting-row">
            <span>朗读中文释义</span>
            <input
              type="checkbox"
              checked={cfg.speakZh}
              onChange={(e) => onUpdateDriving({ speakZh: e.target.checked })}
            />
          </label>

          <label className="setting-row">
            <span>朗读英文例句</span>
            <input
              type="checkbox"
              checked={cfg.speakExample}
              onChange={(e) => onUpdateDriving({ speakExample: e.target.checked })}
            />
          </label>
        </>
      )}

      <label className="setting-row">
        <span>队列播完自动循环</span>
        <input
          type="checkbox"
          checked={cfg.loopQueue}
          onChange={(e) => onUpdateDriving({ loopQueue: e.target.checked })}
        />
      </label>

      <div className="setting-row column">
        <span>播放页快捷打标按钮（可多选，不选则不显示）</span>
        <div className="chip-row">
          {state.tags.map((tag) => {
            const active = cfg.quickTagIds.includes(tag.id);
            return (
              <button
                key={tag.id}
                type="button"
                className={`chip tag-chip color-${tag.color} ${active ? "active" : ""}`}
                onClick={() =>
                  onUpdateDriving({
                    quickTagIds: active
                      ? cfg.quickTagIds.filter((id) => id !== tag.id)
                      : [...cfg.quickTagIds, tag.id]
                  })
                }
              >
                <span className="tag-dot" />
                {tag.name}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
