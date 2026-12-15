import { useState } from "react";
import type {
  GameLanguage,
  GameMode,
  RoomSettings,
  RoomSettingsPatch,
} from "@skribbly/contracts";

interface RoomSettingsProps {
  settings: RoomSettings;
  isHost: boolean;
  pending?: boolean;
  onUpdate: (patch: RoomSettingsPatch) => void;
}

const LANGUAGES: { value: GameLanguage; label: string }[] = [
  { value: "en", label: "English" },
  { value: "hi", label: "हिन्दी" },
  { value: "fr", label: "Français" },
  { value: "es", label: "Español" },
];

const MODES: { value: GameMode; label: string; description: string }[] = [
  { value: "normal", label: "Normal", description: "Classic hidden word with progressive hints." },
  { value: "hidden", label: "Hidden", description: "No letters are revealed during a turn." },
  { value: "combination", label: "Combination", description: "Mix normal and hidden turns." },
];

function SettingSelect<T extends string | number>({
  label,
  value,
  options,
  disabled,
  onChange,
  testId,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  disabled: boolean;
  onChange: (value: T) => void;
  testId: string;
}) {
  return (
    <label className="room-setting">
      <span className="room-setting__label">{label}</span>
      <select
        className="text-input room-setting__select"
        data-testid={testId}
        disabled={disabled}
        onChange={(event) => {
          const option = options.find((item) => String(item.value) === event.target.value);
          if (option) onChange(option.value);
        }}
        value={String(value)}
      >
        {options.map((option) => (
          <option key={String(option.value)} value={String(option.value)}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

export function RoomSettingsPanel({ settings, isHost, pending = false, onUpdate }: RoomSettingsProps) {
  const [wordDraft, setWordDraft] = useState("");
  const mode = MODES.find((item) => item.value === settings.gameMode) ?? MODES[0];

  function addWord() {
    if (pending) return;
    const word = wordDraft.trim();
    if (!word || settings.customWords.some((item) => item.toLocaleLowerCase() === word.toLocaleLowerCase())) {
      return;
    }
    onUpdate({ customWords: [...settings.customWords, word] });
    setWordDraft("");
  }

  return (
    <section className="room-settings-panel" aria-labelledby="room-settings-heading">
      <div className="room-panel-heading">
        <div>
          <span className="section-kicker">MAKE IT YOUR GAME</span>
          <h2 id="room-settings-heading">Room settings</h2>
        </div>
        <span className="settings-lock">{isHost ? "✎ Host controls" : "♧ Host only"}</span>
      </div>

      <div className="room-settings-grid">
        <SettingSelect
          disabled={!isHost || pending}
          label="Maximum players"
          onChange={(value) => onUpdate({ maximumPlayers: value })}
          options={[2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((value) => ({ value, label: value + " players" }))}
          testId="maximum-players-select"
          value={settings.maximumPlayers}
        />
        <SettingSelect
          disabled={!isHost || pending}
          label="Number of rounds"
          onChange={(value) => onUpdate({ rounds: value })}
          options={[2, 3, 4, 5, 6, 7, 8, 9, 10].map((value) => ({ value, label: value + " rounds" }))}
          testId="rounds-select"
          value={settings.rounds}
        />
        <SettingSelect
          disabled={!isHost || pending}
          label="Drawing time"
          onChange={(value) => onUpdate({ drawingTime: value })}
          options={[30, 45, 60, 80, 90, 120, 150, 180].map((value) => ({ value, label: value + " seconds" }))}
          testId="drawing-time-select"
          value={settings.drawingTime}
        />
        <SettingSelect
          disabled={!isHost || pending}
          label="Language"
          onChange={(value) => onUpdate({ language: value })}
          options={LANGUAGES}
          testId="game-language-select"
          value={settings.language}
        />
        <SettingSelect
          disabled={!isHost || pending}
          label="Word choices"
          onChange={(value) => onUpdate({ wordChoices: value })}
          options={[2, 3, 4].map((value) => ({ value, label: value + " choices" }))}
          testId="word-choices-select"
          value={settings.wordChoices}
        />
        <SettingSelect
          disabled={!isHost || pending}
          label="Number of hints"
          onChange={(value) => onUpdate({ hints: value })}
          options={[0, 1, 2, 3, 4, 5].map((value) => ({ value, label: value === 0 ? "No hints" : String(value) }))}
          testId="hints-select"
          value={settings.hints}
        />
      </div>

      <div className="room-setting room-setting--mode">
        <span className="room-setting__label">Game mode</span>
        <div className="mode-options">
          {MODES.map((item) => (
            <button
              key={item.value}
              aria-pressed={settings.gameMode === item.value}
              className={"mode-option" + (settings.gameMode === item.value ? " is-selected" : "")}
              disabled={!isHost || pending}
              onClick={() => onUpdate({ gameMode: item.value })}
              type="button"
            >
              <strong>{item.label}</strong>
              <span>{item.description}</span>
            </button>
          ))}
        </div>
      </div>

      <div className="room-custom-words">
        <div className="custom-words-heading">
          <div>
            <span className="room-setting__label">Custom words</span>
            <p>Add words your group wants to draw. Up to 50 words.</p>
          </div>
          <span className="custom-word-count">{isHost ? settings.customWords.length + "/50" : "PRIVATE"}</span>
        </div>
        {!isHost ? (
          <p className="custom-words-empty">The custom word list is private to the host.</p>
        ) : settings.customWords.length > 0 ? (
          <div className="custom-word-list">
            {settings.customWords.map((word, index) => (
              <span className="custom-word-chip" key={word + "-" + index}>
                {word}
                <button
                  aria-label={"Remove " + word}
                  disabled={pending}
                  onClick={() => {
                    const nextWords = settings.customWords.filter((_, wordIndex) => wordIndex !== index);
                    onUpdate({
                      customWords: nextWords,
                      ...(settings.customOnly && nextWords.length === 0 ? { customOnly: false } : {}),
                    });
                  }}
                  type="button"
                >×</button>
              </span>
            ))}
          </div>
        ) : (
          <p className="custom-words-empty">No custom words added yet.</p>
        )}
        {isHost ? (
          <div className="custom-word-entry">
            <input
              disabled={pending}
              aria-label="Add a custom word"
              className="text-input"
              maxLength={40}
              onChange={(event) => setWordDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addWord();
                }
              }}
              placeholder="Type a word..."
              value={wordDraft}
            />
            <button
              className="button button--secondary"
              disabled={pending || !wordDraft.trim() || settings.customWords.length >= 50}
              onClick={addWord}
              type="button"
            >Add word</button>
          </div>
        ) : null}
        <label className="custom-only-toggle">
          <input
            checked={settings.customOnly}
            disabled={!isHost || pending || settings.customWords.length === 0}
            onChange={(event) => onUpdate({ customOnly: event.target.checked })}
            type="checkbox"
          />
          <span>
            <strong>Use only my custom words</strong>
            <small>When enabled, the game will draw words exclusively from this list.</small>
          </span>
        </label>
      </div>

      {!isHost ? (
        <p className="settings-readonly-note">Only the host can change these settings.</p>
      ) : (
        <p className="settings-readonly-note">
          {mode?.description} Changes are shared with everyone in the room.
        </p>
      )}
    </section>
  );
}
