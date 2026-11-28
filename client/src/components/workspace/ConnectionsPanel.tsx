import type { IntegrationStatus, MeetingSession } from '@second-chair/contracts';
import { Button, DetailRow } from '../ui';

export interface ConnectionsPanelProps {
  status: IntegrationStatus | null;
  session: MeetingSession | null;
  glassesConnected: boolean;
  reloadingNotes: boolean;
  onReloadNotes: () => void;
  onStartPairing: () => void;
}

export function ConnectionsPanel({
  status,
  session,
  glassesConnected,
  reloadingNotes,
  onReloadNotes,
  onStartPairing,
}: ConnectionsPanelProps) {
  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-2">
        <h1 className="text-[28px] font-medium text-[#171A20] sm:text-[36px]">Connections</h1>
        <p className="text-[15px] leading-relaxed text-[#5C5E62] sm:text-[16px]">
          All keys stay on your server. Audio is never saved, and emails are created as drafts only.
        </p>
      </div>

      <div className="flex flex-col">
        <DetailRow
          label="Even G2 glasses"
          description="Connect through the Even Hub app or desktop simulator."
          value={glassesConnected ? 'Connected' : 'Companion mode'}
        />

        <DetailRow
          label="Notion workspace"
          description="Searches your notes for live answers and saves approved tasks."
          value={
            status?.notion
              ? `${session?.notesIndexedCount ?? 0} pages ready`
              : 'Not configured on server'
          }
          action={
            <Button
              variant="secondary"
              size="sm"
              onClick={onReloadNotes}
              disabled={!status?.notion || reloadingNotes}
            >
              {reloadingNotes ? 'Reloading...' : 'Reload notes'}
            </Button>
          }
        />

        <DetailRow
          label="Gmail drafts"
          description="Sign in once from your phone with a six character code. Drafts only."
          value={
            session?.gmailConnected
              ? session.gmailEmail ?? 'Connected'
              : status?.googleOAuth
                ? 'Ready to pair'
                : 'Not configured on server'
          }
          action={
            <Button variant="dark" size="sm" onClick={onStartPairing}>
              {session?.gmailConnected ? 'Reconnect Gmail' : 'Connect Gmail'}
            </Button>
          }
        />

        <DetailRow
          label="AI intelligence"
          description="Answers questions strictly from your notes and catches spoken promises."
          value={
            status?.ai === 'gemini-groq'
              ? 'Gemini and Groq'
              : status?.ai === 'gemini'
                ? 'Gemini'
                : status?.ai === 'groq'
                  ? 'Groq'
                  : 'Not configured on server'
          }
        />

        <DetailRow
          label="Live speech transcription"
          description="Turns spoken meeting audio into temporary text in memory."
          value={
            status?.stt === 'groq'
              ? 'Groq Whisper'
              : status?.stt === 'openai'
                ? 'OpenAI Whisper'
                : 'Not configured on server'
          }
        />

        <DetailRow
          label="Backend database"
          description="Stores sessions, encrypted Gmail credentials, and approved tasks."
          value={status?.storageBackend === 'supabase' ? 'Supabase' : 'Local SQLite'}
        />
      </div>
    </div>
  );
}
