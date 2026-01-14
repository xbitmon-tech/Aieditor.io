import React, { useEffect, useRef, useState } from 'react';
import { TimelineEvent, MangaPanel } from '../types';

interface VideoPlayerProps {
  timeline: TimelineEvent[];
  panels: MangaPanel[];
  audioFile: File | null;
  currentTime: number;
  isPlaying: boolean;
  onTimeUpdate: (time: number) => void;
  onEnded: () => void;
}

const VideoPlayer: React.FC<VideoPlayerProps> = ({
  timeline,
  panels,
  audioFile,
  currentTime,
  isPlaying,
  onTimeUpdate,
  onEnded
}) => {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [currentPanel, setCurrentPanel] = useState<MangaPanel | null>(null);

  // Sync Audio Playback State
  useEffect(() => {
    if (audioRef.current) {
      if (isPlaying && audioRef.current.paused) {
        audioRef.current.play();
      } else if (!isPlaying && !audioRef.current.paused) {
        audioRef.current.pause();
      }
    }
  }, [isPlaying]);

  // Sync Audio Time (if seeked externally)
  useEffect(() => {
    if (audioRef.current) {
      if (Math.abs(audioRef.current.currentTime - currentTime) > 0.3) {
        audioRef.current.currentTime = currentTime;
      }
    }
  }, [currentTime]);

  // Determine Visible Panel
  useEffect(() => {
    const event = timeline.find(
      (t) => currentTime >= t.startTime && currentTime < t.endTime
    );
    if (event) {
      const panel = panels.find((p) => p.id === event.panelId);
      if (panel) setCurrentPanel(panel);
    } else if (timeline.length > 0 && currentTime < timeline[0].startTime) {
       // Intro / Pre-roll
       setCurrentPanel(null);
    } else if (timeline.length > 0 && currentTime >= timeline[timeline.length - 1].endTime) {
       // Outro
       setCurrentPanel(null);
    }
  }, [currentTime, timeline, panels]);

  // Handle Audio File Loading
  useEffect(() => {
    if (audioFile && audioRef.current) {
      const url = URL.createObjectURL(audioFile);
      audioRef.current.src = url;
      return () => URL.revokeObjectURL(url);
    }
  }, [audioFile]);

  return (
    <div className="relative aspect-video bg-black rounded-lg overflow-hidden shadow-2xl border border-slate-800">
      {/* Visual Canvas */}
      <div className="w-full h-full flex items-center justify-center">
        {currentPanel ? (
          <div className="relative w-full h-full overflow-hidden">
             {/* 
                Key ensures React remounts the img triggering the animation.
                object-cover ensures no black bars during zoom.
             */}
            <img 
              key={currentPanel.id} 
              src={currentPanel.url} 
              alt="Scene" 
              className="absolute inset-0 w-full h-full object-cover"
              style={{
                willChange: 'transform, opacity',
                animation: 'fadeIn 0.8s ease-out forwards, kenburns 20s linear forwards'
              }}
            />
          </div>
        ) : (
            <div className="text-slate-500 font-mono text-sm animate-pulse z-10">
                {audioFile ? (isPlaying ? "Waiting for start..." : "Ready to Play") : "No Audio Source"}
            </div>
        )}
      </div>

      {/* Audio Element (Hidden) */}
      <audio
        ref={audioRef}
        onTimeUpdate={() => {
            if(audioRef.current) onTimeUpdate(audioRef.current.currentTime);
        }}
        onEnded={onEnded}
      />
      
      {/* Styles for animation */}
      <style>{`
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }
        @keyframes kenburns {
          0% { transform: scale(1.0) translate(0, 0); }
          100% { transform: scale(1.15) translate(1%, 1%); }
        }
      `}</style>
    </div>
  );
};

export default VideoPlayer;