import { GoogleGenAI, Type } from "@google/genai";
import { AudioSegment, MangaPanel } from "../types";

// Helper to convert File to Base64
const fileToGenerativePart = async (file: File): Promise<string> => {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const base64String = reader.result as string;
      // Remove data url prefix (e.g. "data:image/jpeg;base64,")
      const base64 = base64String.split(",")[1];
      resolve(base64);
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
};

export const analyzeAudioContent = async (
  audioFile: File
): Promise<AudioSegment[]> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  const base64Audio = await fileToGenerativePart(audioFile);

  // Using gemini-3-flash-preview for robust multimodal analysis with JSON schema support
  const modelId = "gemini-3-flash-preview";

  const prompt = `
    Analyze this narration audio (Hindi/Hinglish) for a manga recap.
    Split the audio into meaningful narrative segments based on semantic context changes.
    
    IMPORTANT RULES:
    1. Segments should ideally be between 3 to 10 seconds.
    2. Extract keywords, mood, and characters mentioned.
    3. Return strictly JSON.
  `;

  try {
    const response = await ai.models.generateContent({
      model: modelId,
      contents: {
        parts: [
          {
            inlineData: {
              mimeType: audioFile.type || "audio/mp3",
              data: base64Audio,
            },
          },
          { text: prompt },
        ],
      },
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              startTime: { type: Type.NUMBER, description: "Start time in seconds" },
              endTime: { type: Type.NUMBER, description: "End time in seconds" },
              text: { type: Type.STRING, description: "Transcribed text" },
              context: {
                type: Type.OBJECT,
                properties: {
                  mood: { type: Type.STRING },
                  action: { type: Type.BOOLEAN },
                  characters: { type: Type.ARRAY, items: { type: Type.STRING } },
                  keywords: { type: Type.ARRAY, items: { type: Type.STRING } },
                },
                required: ["mood", "action", "keywords"],
              },
            },
            required: ["startTime", "endTime", "text", "context"],
          },
        },
      },
    });

    if (response.text) {
      return JSON.parse(response.text) as AudioSegment[];
    }
    throw new Error("No response from Gemini");
  } catch (e) {
    console.error("Audio analysis failed", e);
    throw e;
  }
};

export const analyzePanelBatch = async (
  panels: MangaPanel[]
): Promise<Map<string, MangaPanel["analysis"]>> => {
  const ai = new GoogleGenAI({ apiKey: process.env.API_KEY });
  // Using gemini-3-flash-preview as it supports responseSchema with images, unlike the nano/banana models
  const modelId = "gemini-3-flash-preview";
  const results = new Map<string, MangaPanel["analysis"]>();

  // Increased batch size for faster processing
  const BATCH_SIZE = 5; 

  for (let i = 0; i < panels.length; i += BATCH_SIZE) {
    const batch = panels.slice(i, i + BATCH_SIZE);
    
    const promises = batch.map(async (panel) => {
        const base64Image = await fileToGenerativePart(panel.file);
        
        try {
            const response = await ai.models.generateContent({
                model: modelId,
                contents: {
                    parts: [
                        { inlineData: { mimeType: panel.file.type, data: base64Image } },
                        { text: "Analyze this manga panel. Describe the visual content, characters present, action intensity (low/medium/high), and mood." }
                    ]
                },
                config: {
                    responseMimeType: "application/json",
                    responseSchema: {
                        type: Type.OBJECT,
                        properties: {
                            description: { type: Type.STRING },
                            characters: { type: Type.ARRAY, items: { type: Type.STRING } },
                            actionIntensity: { type: Type.STRING, enum: ["low", "medium", "high"] },
                            mood: { type: Type.STRING }
                        },
                        required: ["description", "actionIntensity", "mood"]
                    }
                }
            });
             if (response.text) {
                return { id: panel.id, data: JSON.parse(response.text) };
            }
        } catch (e) {
            console.error(`Failed to analyze panel ${panel.id}`, e);
            return { id: panel.id, data: null };
        }
        return { id: panel.id, data: null };
    });

    const batchResults = await Promise.all(promises);
    batchResults.forEach(r => {
        if(r.data) results.set(r.id, r.data);
    });
  }

  return results;
};