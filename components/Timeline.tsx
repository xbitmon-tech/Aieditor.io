import React, { useRef, useEffect } from 'react';
import { TimelineEvent, MangaPanel } from '../types';

interface TimelineProps {
  timeline: TimelineEvent[];
  panels: MangaPanel[];
  currentTime: number;
  onSeek: (time: number) => void;
}

const Timeline: React.FC<TimelineProps> = ({ timeline, panels, currentTime, onSeek }) => {
  const containerRef = useRef<HTMLDivElement>(null);

  // Auto-scroll to current time
  useEffect(() => {
    if (containerRef.current) {
        const activeIndex = timeline.findIndex(t => currentTime >= t.startTime && currentTime < t.endTime);
        if (activeIndex !== -1) {
            const element = containerRef.current.children[activeIndex] as HTMLElement;
            if (element) {
                // Smooth scroll horizontally
                element.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
            }
        }
    }
  }, [currentTime, timeline]);

  const totalDuration = timeline.length > 0 ? timeline[timeline.length - 1].endTime : 0;

  return (
    <div className="w-full bg-slate-900 border-t border-slate-700 h-48 flex flex-col">
      <div className="flex justify-between px-4 py-2 text-xs text-slate-400 font-mono">
        <span>00:00</span>
        <span>Timeline ({timeline.length} clips)</span>
        <span>{new Date(totalDuration * 1000).toISOString().substr(14, 5)}</span>
      </div>
      
      <div 
        ref={containerRef}
        className="flex-1 overflow-x-auto flex items-center px-4 space-x-1 pb-4"
      >
        {timeline.map((event, idx) => {
          const panel = panels.find((p) => p.id === event.panelId);
          const isActive = currentTime >= event.startTime && currentTime < event.endTime;
          const duration = event.endTime - event.startTime;
          // Scale width: 1 second = 40px
          const width = Math.max(60, duration * 40);

          return (
            <div
              key={event.id}
              onClick={() => onSeek(event.startTime)}
              className={`
                relative flex-shrink-0 h-32 rounded-md overflow-hidden border-2 cursor-pointer transition-all group
                ${isActive ? 'border-red-500 shadow-[0_0_15px_rgba(239,68,68,0.5)] scale-105 z-10' : 'border-slate-700 opacity-70 hover:opacity-100'}
              `}
              style={{ width: `${width}px` }}
            >
              {panel && (
                <img
                  src={panel.url}
                  alt="Panel"
                  className="w-full h-full object-cover"
                />
              )}
              
              {/* Overlay Info */}
              <div className="absolute bottom-0 left-0 right-0 bg-black/70 text-[10px] p-1 text-white truncate">
                 #{idx + 1} ({duration.toFixed(1)}s)
              </div>
              
              {/* Tooltip */}
              <div className="absolute inset-0 bg-black/80 p-2 opacity-0 group-hover:opacity-100 transition-opacity text-[10px] text-slate-200 overflow-hidden">
                <p className="font-bold text-red-400">Match: {(event.confidence * 100).toFixed(0)}%</p>
                <p className="line-clamp-3">{event.reason}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default Timeline;