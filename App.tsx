import React, { useState, useEffect, useCallback, useRef } from 'react';
import { AppState, MangaPanel, AudioSegment, TimelineEvent, MIN_PANEL_DURATION, MAX_PANEL_DURATION } from './types';
import { analyzeAudioContent, analyzePanelBatch } from './services/geminiService';
import Timeline from './components/Timeline';
import VideoPlayer from './components/VideoPlayer';

// Placeholder icons
const UploadIcon = () => (
  <svg className="w-8 h-8 mb-2 text-slate-400" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"></path></svg>
);

const PlayIcon = () => (
    <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24"><path d="M8 5v14l11-7z"/></svg>
);
const PauseIcon = () => (
    <svg className="w-6 h-6" fill="currentColor" viewBox="0 0 24 24"><path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z"/></svg>
);

export default function App() {
  const [state, setState] = useState<AppState>({
    audioFile: null,
    panels: [],
    status: 'idle',
    progress: 0,
    statusMessage: '',
    timeline: [],
    currentTime: 0,
    isPlaying: false,
  });

  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [exportResolution, setExportResolution] = useState<'720p' | '1080p'>('1080p');

  // Cache loaded images for rendering
  const imageCache = useRef<Map<string, HTMLImageElement>>(new Map());

  const handleAudioUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      setState(prev => ({ ...prev, audioFile: e.target.files![0] }));
    }
  };

  const handlePanelsUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const files = Array.from(e.target.files) as File[];
      const newPanels: MangaPanel[] = files.map(file => ({
        id: crypto.randomUUID(),
        file,
        url: URL.createObjectURL(file)
      })).sort((a, b) => a.file.name.localeCompare(b.file.name, undefined, { numeric: true, sensitivity: 'base' }));

      setState(prev => ({ ...prev, panels: newPanels }));
    }
  };

  const preloadImages = async () => {
      const promises = state.panels.map(panel => {
          return new Promise<void>((resolve, reject) => {
              if (imageCache.current.has(panel.id)) {
                  resolve();
                  return;
              }
              const img = new Image();
              img.onload = () => {
                  imageCache.current.set(panel.id, img);
                  resolve();
              };
              img.onerror = reject;
              img.src = panel.url;
          });
      });
      await Promise.all(promises);
  };

  const handleExportVideo = async () => {
      if (!state.audioFile || state.timeline.length === 0) return;
      
      setIsRendering(true);
      setRenderProgress(0);

      try {
          // 1. Preload Images
          await preloadImages();

          // 2. Setup Canvas
          const canvas = document.createElement('canvas');
          const width = exportResolution === '1080p' ? 1920 : 1280;
          const height = exportResolution === '1080p' ? 1080 : 720;
          
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error("Could not create canvas context");

          // 3. Setup Audio
          const audioCtx = new (window.AudioContext || (window as any).webkitAudioContext)();
          const dest = audioCtx.createMediaStreamDestination();
          const sourceNode = audioCtx.createBufferSource();

          const arrayBuffer = await state.audioFile.arrayBuffer();
          const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
          sourceNode.buffer = audioBuffer;
          sourceNode.connect(dest);
          
          // 4. Setup Recorder
          const stream = canvas.captureStream(30); // 30 FPS
          const combinedStream = new MediaStream([
              ...stream.getVideoTracks(),
              ...dest.stream.getAudioTracks()
          ]);

          // Use a higher bitrate for 1080p
          const bitrate = exportResolution === '1080p' ? 5000000 : 2500000;
          const chunks: Blob[] = [];
          const recorder = new MediaRecorder(combinedStream, {
              mimeType: 'video/webm;codecs=vp9',
              videoBitsPerSecond: bitrate
          });

          recorder.ondataavailable = (e) => {
              if (e.data.size > 0) chunks.push(e.data);
          };

          recorder.onstop = () => {
              const blob = new Blob(chunks, { type: 'video/webm' });
              const url = URL.createObjectURL(blob);
              const a = document.createElement('a');
              a.href = url;
              a.download = `manga_recap_${exportResolution}.webm`;
              a.click();
              
              // Cleanup
              sourceNode.stop();
              audioCtx.close();
              setIsRendering(false);
          };

          // 5. Start Render Loop
          recorder.start();
          sourceNode.start(0);
          const startTime = performance.now();
          const duration = audioBuffer.duration * 1000;

          const renderLoop = () => {
              const now = performance.now();
              const elapsed = now - startTime;
              const currentTimeSec = elapsed / 1000;

              setRenderProgress(Math.min(100, (elapsed / duration) * 100));

              if (currentTimeSec >= audioBuffer.duration) {
                  recorder.stop();
                  return;
              }

              // Draw Logic
              ctx.fillStyle = '#000';
              ctx.fillRect(0, 0, width, height);

              const event = state.timeline.find(t => currentTimeSec >= t.startTime && currentTimeSec < t.endTime);
              if (event) {
                  const img = imageCache.current.get(event.panelId);
                  if (img) {
                      // Ken Burns Calculation (Matches VideoPlayer CSS: scale 1.15 over 20s approx)
                      const segmentDuration = event.endTime - event.startTime;
                      const segmentProgress = Math.max(0, Math.min(1, (currentTimeSec - event.startTime) / segmentDuration));
                      // We map progress 0..1 to scale 1.0..1.15
                      // Note: CSS uses 20s duration. If segment is 4s, it only goes to 1.03.
                      // To match visual "smoothness" and speed, we should limit the max scale based on time,
                      // OR we just use a consistent slow crawl.
                      // Let's use a time-based constant crawl speed to match "linear 20s"
                      // 20s to go 1.0 -> 1.15 means 0.0075 scale per second.
                      
                      const timeSinceStart = currentTimeSec - event.startTime;
                      const scale = 1 + (timeSinceStart * 0.0075); 

                      // Draw Image Cover + Scale
                      const imgRatio = img.width / img.height;
                      const canvasRatio = canvas.width / canvas.height;
                      
                      let renderWidth = canvas.width;
                      let renderHeight = canvas.height;
                      let offsetX = 0;
                      let offsetY = 0;

                      // Calculate dimensions to COVER the canvas
                      if (imgRatio > canvasRatio) {
                          // Image is wider than canvas (landscape on 16:9)
                          renderHeight = canvas.height;
                          renderWidth = canvas.height * imgRatio;
                          offsetX = (canvas.width - renderWidth) / 2;
                      } else {
                          // Image is taller (portrait on 16:9)
                          renderWidth = canvas.width;
                          renderHeight = canvas.width / imgRatio;
                          offsetY = (canvas.height - renderHeight) / 2;
                      }

                      // Apply Scale centered
                      const scaledWidth = renderWidth * scale;
                      const scaledHeight = renderHeight * scale;
                      const scaledX = offsetX - (scaledWidth - renderWidth) / 2;
                      const scaledY = offsetY - (scaledHeight - renderHeight) / 2;

                      ctx.drawImage(img, scaledX, scaledY, scaledWidth, scaledHeight);
                  }
              }

              requestAnimationFrame(renderLoop);
          };

          renderLoop();

      } catch (e: any) {
          console.error(e);
          setIsRendering(false);
          alert("Export failed: " + e.message);
      }
  };

  // --- CORE LOGIC: SEQUENCE GENERATION ---
  const generateSequence = (audioSegments: AudioSegment[], panelAnalyses: Map<string, any>) => {
    const timeline: TimelineEvent[] = [];
    const usedPanelIds = new Set<string>();
    let availablePanels = [...state.panels]; 

    // Find the first unused panel index. This serves as our "Anchor" for the story flow.
    // We want the sequence to naturally progress from 0 -> N.
    const getAnchorIndex = (excluded: Set<string>): number => {
        for(let i = 0; i < availablePanels.length; i++) {
            if (!excluded.has(availablePanels[i].id)) return i;
        }
        return -1; // All used
    };

    const findBestPanel = (context: AudioSegment['context'], excludeIds: Set<string>): { id: string, score: number, reason: string } | null => {
        let bestScore = -Infinity;
        let bestId = null;
        let bestReason = "Sequence";

        const anchorIndex = getAnchorIndex(excludeIds);
        if (anchorIndex === -1) {
             // Fallback: If all used, pick random (should be rare)
             const rnd = availablePanels[Math.floor(Math.random() * availablePanels.length)];
             return { id: rnd.id, score: 0, reason: "Recycled (End of Panels)" };
        }

        availablePanels.forEach((panel, index) => {
            if (excludeIds.has(panel.id)) return;

            const analysis = panelAnalyses.get(panel.id);
            let score = 0;
            const reasons: string[] = [];

            // --- 1. SEQUENTIAL FLOW (The "River") ---
            // Calculate distance from the anchor (the next natural panel)
            const dist = index - anchorIndex;
            
            // Baseline Score:
            // Distance 0 (The Anchor): +10.0
            // Distance 1..5: Decays (9.0 ... 0.0)
            // Distance > 5: Negative penalty to prevent skipping too far
            
            if (dist === 0) {
                score += 10.0;
                reasons.push("Next Sequential");
            } else {
                // Penalize jumping ahead, but allow small jumps (window of 5 panels)
                score += 10.0 - (dist * 2.0); 
            }

            // --- 2. SEMANTIC OVERRIDES ---
            // Only allow semantic matching to override the sequence if it's within a reasonable window
            // or if the match is EXTREMELY strong (Character match).
            
            if (analysis) {
                 // Character Match (Very Strong)
                 const commonChars = context.characters.filter(c => 
                     analysis.characters.some((pc: string) => pc.toLowerCase().includes(c.toLowerCase()))
                 );
                 if (commonChars.length > 0) {
                     // Strong enough to jump 2-3 panels ahead, or pull back slightly if we missed it
                     score += 8.0; 
                     reasons.push(`Char: ${commonChars[0]}`);
                 }

                 // Action Match
                 if (context.action && (analysis.actionIntensity === 'high' || analysis.actionIntensity === 'medium')) {
                     score += 3.0;
                     reasons.push("Action");
                 }

                 // Mood Match
                 if (context.mood && analysis.mood && context.mood.toLowerCase().includes(analysis.mood.toLowerCase())) {
                     score += 2.0;
                     reasons.push("Mood");
                 }
            } else {
                 // If no analysis available, rely purely on sequence
                 if (dist === 0) score += 2.0;
            }

            if (score > bestScore) {
                bestScore = score;
                bestId = panel.id;
                bestReason = reasons.length > 0 ? reasons.join(", ") : "Sequential Flow";
            }
        });

        return bestId ? { id: bestId, score: bestScore, reason: bestReason } : null;
    };

    // Processing Loop
    for (const segment of audioSegments) {
        let segmentDuration = segment.endTime - segment.startTime;
        let segmentStart = segment.startTime;

        const requiredPanels = Math.ceil(segmentDuration / MAX_PANEL_DURATION);
        const durationPerPanel = segmentDuration / requiredPanels;

        for (let i = 0; i < requiredPanels; i++) {
             const match = findBestPanel(segment.context, usedPanelIds);
             
             let panelId: string;
             let reason: string;
             let confidence: number;

             if (match) {
                 panelId = match.id;
                 reason = match.reason;
                 confidence = Math.max(0, Math.min(1, match.score / 20)); // Normalize roughly
             } else {
                 // Should not happen with new logic unless all used
                 const nextUnused = availablePanels.find(p => !usedPanelIds.has(p.id));
                 if (nextUnused) {
                     panelId = nextUnused.id;
                     reason = "Sequential Fallback";
                     confidence = 0.1;
                 } else {
                     panelId = availablePanels[0].id;
                     reason = "Forced Reuse";
                     confidence = 0.0;
                 }
             }

             usedPanelIds.add(panelId);
             
             timeline.push({
                 id: crypto.randomUUID(),
                 startTime: segmentStart,
                 endTime: segmentStart + durationPerPanel,
                 panelId: panelId,
                 confidence: confidence,
                 reason: reason
             });

             segmentStart += durationPerPanel;
        }
    }

    setState(prev => ({ 
        ...prev, 
        timeline, 
        status: 'ready', 
        statusMessage: 'Timeline generated successfully!' 
    }));
  };

  const startProcessing = async () => {
    if (!state.audioFile || state.panels.length === 0) return;

    setState(prev => ({ ...prev, status: 'analyzing_audio', statusMessage: 'Analyzing narration audio...', progress: 10 }));

    try {
        const audioSegments = await analyzeAudioContent(state.audioFile);
        
        setState(prev => ({ ...prev, status: 'analyzing_images', statusMessage: `Analyzing ${state.panels.length} panels...`, progress: 40 }));

        const panelAnalyses = await analyzePanelBatch(state.panels);
        
        setState(prev => ({ ...prev, status: 'sequencing', statusMessage: 'Aligning story timeline...', progress: 80 }));

        generateSequence(audioSegments, panelAnalyses);

    } catch (error: any) {
        console.error(error);
        setState(prev => ({ ...prev, status: 'error', statusMessage: `Error: ${error.message}` }));
    }
  };

  // --- RENDER HELPERS ---
  const renderSidebar = () => (
    <div className="w-80 bg-slate-800 border-r border-slate-700 flex flex-col h-screen overflow-hidden">
      <div className="p-4 border-b border-slate-700">
        <h1 className="text-xl font-bold text-transparent bg-clip-text bg-gradient-to-r from-red-500 to-purple-600">
          MangaFlow AI
        </h1>
        <p className="text-xs text-slate-400 mt-1">Automated Recap Engine</p>
      </div>

      <div className="p-4 space-y-6 overflow-y-auto flex-1">
        
        {/* Audio Input */}
        <div className="space-y-2">
            <label className="text-xs font-semibold uppercase text-slate-500">1. Narration (Audio)</label>
            <div className={`border-2 border-dashed rounded-lg p-4 text-center transition-colors ${state.audioFile ? 'border-green-500 bg-green-500/10' : 'border-slate-600 hover:border-slate-500'}`}>
                <input type="file" accept="audio/*" onChange={handleAudioUpload} className="hidden" id="audio-upload" />
                <label htmlFor="audio-upload" className="cursor-pointer flex flex-col items-center justify-center">
                    {state.audioFile ? (
                        <span className="text-sm font-medium text-green-400 truncate w-full">{state.audioFile.name}</span>
                    ) : (
                        <>
                            <UploadIcon />
                            <span className="text-xs text-slate-400">Upload MP3/WAV (Hindi/Eng)</span>
                        </>
                    )}
                </label>
            </div>
        </div>

        {/* Images Input */}
        <div className="space-y-2">
            <label className="text-xs font-semibold uppercase text-slate-500">2. Manga Panels (Images)</label>
            <div className={`border-2 border-dashed rounded-lg p-4 text-center transition-colors ${state.panels.length > 0 ? 'border-green-500 bg-green-500/10' : 'border-slate-600 hover:border-slate-500'}`}>
                <input type="file" accept="image/*" multiple onChange={handlePanelsUpload} className="hidden" id="panels-upload" />
                <label htmlFor="panels-upload" className="cursor-pointer flex flex-col items-center justify-center">
                    {state.panels.length > 0 ? (
                        <span className="text-sm font-medium text-green-400">{state.panels.length} Panels Loaded</span>
                    ) : (
                        <>
                            <UploadIcon />
                            <span className="text-xs text-slate-400">Select Images</span>
                        </>
                    )}
                </label>
            </div>
            
            {/* Mini Grid Preview */}
            {state.panels.length > 0 && (
                <div className="grid grid-cols-4 gap-1 mt-2 max-h-40 overflow-y-auto pr-1">
                    {state.panels.map(p => (
                        <img key={p.id} src={p.url} className="w-full h-12 object-cover rounded opacity-70" alt="" />
                    ))}
                </div>
            )}
        </div>
      </div>

      <div className="p-4 border-t border-slate-700">
        <button 
            disabled={state.status !== 'idle' || !state.audioFile || state.panels.length === 0}
            onClick={startProcessing}
            className={`w-full py-3 rounded-md font-bold text-sm tracking-wide uppercase transition-all
                ${state.status === 'idle' && state.audioFile && state.panels.length > 0 
                    ? 'bg-red-600 hover:bg-red-500 text-white shadow-lg shadow-red-900/20' 
                    : 'bg-slate-700 text-slate-400 cursor-not-allowed'}
            `}
        >
            {state.status === 'idle' ? 'Generate Sequence' : 'Processing...'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="flex h-screen w-screen bg-slate-950 text-slate-200 overflow-hidden relative">
        {renderSidebar()}
        
        {/* Loading Overlay for Export */}
        {isRendering && (
            <div className="absolute inset-0 z-50 bg-black/90 flex flex-col items-center justify-center backdrop-blur-sm">
                <div className="w-96 space-y-4 text-center">
                    <h2 className="text-2xl font-bold text-white">Rendering Video...</h2>
                    <p className="text-slate-400 text-sm">Please keep this tab open. This happens in real-time to ensure sync.</p>
                    <div className="w-full h-4 bg-slate-800 rounded-full overflow-hidden border border-slate-700">
                        <div 
                            className="h-full bg-gradient-to-r from-red-600 to-purple-600 transition-all duration-300"
                            style={{ width: `${renderProgress}%` }}
                        ></div>
                    </div>
                    <p className="text-slate-500 font-mono">{renderProgress.toFixed(0)}%</p>
                </div>
            </div>
        )}

        <div className="flex-1 flex flex-col min-w-0">
            {/* Header/Toolbar */}
            <div className="h-14 border-b border-slate-800 flex items-center px-6 justify-between bg-slate-900/50 backdrop-blur">
                <div className="flex items-center space-x-4">
                    <span className={`h-2 w-2 rounded-full ${state.status === 'ready' ? 'bg-green-500' : state.status === 'error' ? 'bg-red-500' : 'bg-yellow-500 animate-pulse'}`}></span>
                    <span className="text-sm font-mono text-slate-400">
                        {state.status === 'idle' ? 'Ready to sequence' : state.statusMessage}
                    </span>
                </div>
                {state.status === 'ready' && (
                     <div className="flex items-center space-x-2">
                         <select
                            value={exportResolution}
                            onChange={(e) => setExportResolution(e.target.value as '720p' | '1080p')}
                            className="bg-slate-800 border border-slate-700 text-slate-300 text-xs rounded px-2 py-1.5 focus:outline-none focus:border-red-500 hover:bg-slate-700 transition-colors"
                         >
                            <option value="720p">720p HD</option>
                            <option value="1080p">1080p FHD</option>
                         </select>

                         <button 
                             onClick={() => {
                                 const json = JSON.stringify(state.timeline, null, 2);
                                 const blob = new Blob([json], {type: "application/json"});
                                 const url = URL.createObjectURL(blob);
                                 const a = document.createElement('a');
                                 a.href = url;
                                 a.download = "manga-recap-timeline.json";
                                 a.click();
                             }}
                             className="px-4 py-1.5 rounded border border-slate-600 text-xs hover:bg-slate-800 transition-colors">
                            Export JSON
                         </button>
                         <button 
                             onClick={handleExportVideo}
                             className="px-4 py-1.5 rounded bg-red-600 text-white text-xs font-bold hover:bg-red-500 transition-colors shadow-lg shadow-red-900/20">
                            Export Video
                         </button>
                     </div>
                )}
            </div>

            {/* Main Preview Area */}
            <div className="flex-1 p-8 flex flex-col items-center justify-center relative bg-slate-950/50">
                <div className="w-full max-w-4xl aspect-video relative z-10">
                    <VideoPlayer 
                        timeline={state.timeline}
                        panels={state.panels}
                        audioFile={state.audioFile}
                        currentTime={state.currentTime}
                        isPlaying={state.isPlaying}
                        onTimeUpdate={(t) => setState(prev => ({ ...prev, currentTime: t }))}
                        onEnded={() => setState(prev => ({ ...prev, isPlaying: false }))}
                    />
                    
                    {/* Floating Controls */}
                    <div className="absolute -bottom-16 left-1/2 transform -translate-x-1/2 flex items-center space-x-6">
                        <button 
                            className="p-4 bg-slate-100 text-slate-900 rounded-full hover:scale-105 transition-transform shadow-xl shadow-white/10"
                            onClick={() => setState(prev => ({ ...prev, isPlaying: !prev.isPlaying }))}
                        >
                            {state.isPlaying ? <PauseIcon /> : <PlayIcon />}
                        </button>
                        <div className="text-2xl font-mono font-bold tracking-widest text-slate-500">
                            {new Date(state.currentTime * 1000).toISOString().substr(14, 5)}
                        </div>
                    </div>
                </div>

                {/* Background Decor */}
                <div className="absolute inset-0 z-0 opacity-5 pointer-events-none bg-[url('https://www.transparenttextures.com/patterns/cubes.png')]"></div>
            </div>

            {/* Timeline */}
            <Timeline 
                timeline={state.timeline}
                panels={state.panels}
                currentTime={state.currentTime}
                onSeek={(t) => setState(prev => ({ ...prev, currentTime: t, isPlaying: true }))}
            />
        </div>
    </div>
  );
}