// Voice to text with the browser's own speech recognition (Chrome, Edge, Safari).
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
export const voiceIsSupported = Boolean(Recognition);

const ERRORS = {
  'not-allowed': 'Allow the microphone in your browser to use voice notes.',
  'audio-capture': 'No microphone was found.',
  network: 'Speech recognition needs an internet connection.',
};

// Calls onText once per spoken sentence. Returns a function that stops listening.
export function listen({ onText, onError, onEnd }) {
  const recognition = new Recognition();
  recognition.lang = navigator.language || 'en-US';
  recognition.continuous = true;
  recognition.onresult = (event) => {
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const text = event.results[i][0].transcript.trim();
      if (event.results[i].isFinal && text) onText(text[0].toUpperCase() + text.slice(1));
    }
  };
  recognition.onerror = (event) => { if (ERRORS[event.error]) onError(ERRORS[event.error]); };
  recognition.onend = onEnd;
  recognition.start();
  return () => recognition.stop();
}
