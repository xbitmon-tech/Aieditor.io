export interface MangaPanel {
  id: string;
  file: File;
  url: string;
  analysis?: {
    description: string;
    characters: string[];
    actionIntensity: 'low' | 'medium' | 'high';
    mood: string;
  };
}

export interface AudioSegment {
  startTime: number;
  endTime: number;
  text: string;
  context: {
    mood: string;
    action: boolean;
    characters: string[];
    keywords: string[];
  };
}

export interface TimelineEvent {
  id: string;
  startTime: number;
  endTime: number;
  panelId: string;
  confidence: number;
  reason: string;
}

export interface AppState {
  audioFile: File | null;
  panels: MangaPanel[];
  status: 'idle' | 'analyzing_audio' | 'analyzing_images' | 'sequencing' | 'ready' | 'error';
  progress: number;
  statusMessage: string;
  timeline: TimelineEvent[];
  currentTime: number;
  isPlaying: boolean;
}

export const MIN_PANEL_DURATION = 2.5;
export const MAX_PANEL_DURATION = 4.0;