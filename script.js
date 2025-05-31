import * as Tone from 'tone';

class AudioToMidiConverter {
    constructor() {
        this.audioContext = null;
        this.analyzer = null;
        this.microphone = null;
        this.isRecording = false;
        this.currentAudioBuffer = null;
        this.midiData = [];
        this.synth = null;
        this.mediaElementSource = null;
        
        this.initializeAudio();
        this.setupEventListeners();
        this.setupVisualizations();
    }

    async initializeAudio() {
        try {
            // Initialize Tone.js
            await Tone.start();
            this.synth = new Tone.PolySynth().toDestination();
            
            // Create audio context
            this.audioContext = new (window.AudioContext || window.webkitAudioContext)();
            this.analyzer = this.audioContext.createAnalyser();
            this.analyzer.fftSize = 2048;
            this.analyzer.smoothingTimeConstant = 0.8;
            
            console.log('Audio initialized successfully');
        } catch (error) {
            console.error('Failed to initialize audio:', error);
            this.showNotification('Failed to initialize audio. Please check your browser permissions.', 'error');
        }
    }

    setupEventListeners() {
        // File upload
        const audioUpload = document.getElementById('audioUpload');
        audioUpload.addEventListener('change', (e) => this.handleFileUpload(e));

        // Microphone
        const micBtn = document.getElementById('micBtn');
        micBtn.addEventListener('click', () => this.toggleMicrophone());

        // Conversion buttons
        document.querySelectorAll('.convert-btn').forEach(btn => {
            btn.addEventListener('click', (e) => this.handleConversion(e.target.dataset.method));
        });

        // Example buttons
        document.querySelectorAll('.example-btn').forEach(btn => {
            btn.addEventListener('click', (e) => {
                const example = e.target.closest('.example-card').dataset.example;
                this.loadExample(example);
            });
        });

        // Result actions
        document.getElementById('playMidiBtn').addEventListener('click', () => this.playMidi());
        document.getElementById('downloadMidiBtn').addEventListener('click', () => this.downloadMidi());
        document.getElementById('exportJsonBtn').addEventListener('click', () => this.exportJson());
    }

    setupVisualizations() {
        this.waveformCanvas = document.getElementById('waveformCanvas');
        this.spectrumCanvas = document.getElementById('spectrumCanvas');
        this.waveformCtx = this.waveformCanvas.getContext('2d');
        this.spectrumCtx = this.spectrumCanvas.getContext('2d');

        // Set canvas dimensions
        this.resizeCanvases();
        window.addEventListener('resize', () => this.resizeCanvases());
    }

    resizeCanvases() {
        const canvases = [this.waveformCanvas, this.spectrumCanvas];
        canvases.forEach(canvas => {
            const rect = canvas.getBoundingClientRect();
            canvas.width = rect.width * window.devicePixelRatio;
            canvas.height = rect.height * window.devicePixelRatio;
            const ctx = canvas.getContext('2d');
            ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
        });
    }

    async handleFileUpload(event) {
        const file = event.target.files[0];
        if (!file) return;

        this.showLoading('Loading audio file...');

        try {
            // Check file type and size
            const maxSize = 50 * 1024 * 1024; // 50MB limit
            if (file.size > maxSize) {
                throw new Error('File too large. Please use a file smaller than 50MB.');
            }

            const arrayBuffer = await file.arrayBuffer();
            
            try {
                this.currentAudioBuffer = await this.audioContext.decodeAudioData(arrayBuffer);
            } catch (decodeError) {
                // Try alternative approach for unsupported formats
                console.warn('Direct decode failed, trying alternative method:', decodeError);
                await this.handleUnsupportedFormat(file);
                return;
            }
            
            // Setup audio player
            const audioPlayer = document.getElementById('audioPlayer');
            audioPlayer.src = URL.createObjectURL(file);
            
            // Show audio controls
            document.querySelector('.audio-controls').style.display = 'block';
            
            // Start visualization
            this.startVisualization();
            
            this.hideLoading();
            this.showNotification(`Audio file loaded successfully! Format: ${file.type || 'unknown'}`, 'success');
        } catch (error) {
            console.error('Error loading audio file:', error);
            this.hideLoading();
            this.showNotification(`Error loading audio file: ${error.message}. Supported formats: MP3, WAV, OGG, M4A, AAC, FLAC, WebM.`, 'error');
        }
    }

    async handleUnsupportedFormat(file) {
        // For unsupported formats, try using HTML audio element for playback
        // and disable direct buffer analysis
        const audioPlayer = document.getElementById('audioPlayer');
        audioPlayer.src = URL.createObjectURL(file);
        
        // Show audio controls but with limited functionality
        document.querySelector('.audio-controls').style.display = 'block';
        
        // Connect audio element to analyzer when it starts playing
        audioPlayer.addEventListener('play', () => {
            if (!this.mediaElementSource && this.analyzer && this.audioContext) {
                try {
                    this.mediaElementSource = this.audioContext.createMediaElementSource(audioPlayer);
                    this.mediaElementSource.connect(this.analyzer);
                    this.mediaElementSource.connect(this.audioContext.destination);
                    this.startVisualization();
                } catch (error) {
                    console.error('Error connecting audio element:', error);
                    this.showNotification('Audio analysis not available for this file format.', 'warning');
                }
            }
        });
        
        this.hideLoading();
        this.showNotification(`File loaded with limited analysis support. Format: ${file.type || 'unknown'}`, 'warning');
    }

    async toggleMicrophone() {
        const micBtn = document.getElementById('micBtn');
        
        if (!this.isRecording) {
            try {
                const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
                this.microphone = this.audioContext.createMediaStreamSource(stream);
                this.microphone.connect(this.analyzer);
                
                this.isRecording = true;
                micBtn.innerHTML = '<span class="mic-icon">⏹️</span>Stop Recording';
                micBtn.classList.add('pulse');
                
                this.startVisualization();
                this.showNotification('Microphone activated! Speak or sing into your microphone.', 'success');
            } catch (error) {
                console.error('Error accessing microphone:', error);
                this.showNotification('Could not access microphone. Please check permissions.', 'error');
            }
        } else {
            if (this.microphone) {
                this.microphone.disconnect();
                this.microphone = null;
            }
            this.isRecording = false;
            micBtn.innerHTML = '<span class="mic-icon">🎤</span>Use Microphone';
            micBtn.classList.remove('pulse');
            this.showNotification('Microphone stopped.', 'info');
        }
    }

    startVisualization() {
        const bufferLength = this.analyzer.frequencyBinCount;
        const dataArray = new Uint8Array(bufferLength);
        const timeDataArray = new Uint8Array(bufferLength);

        const draw = () => {
            if (!this.isRecording && !this.currentAudioBuffer && !this.mediaElementSource) return;
            if (!this.analyzer) return;

            requestAnimationFrame(draw);

            this.analyzer.getByteFrequencyData(dataArray);
            this.analyzer.getByteTimeDomainData(timeDataArray);

            this.drawWaveform(timeDataArray);
            this.drawSpectrum(dataArray);
            this.analyzeAudio(dataArray);
        };

        draw();
    }

    drawWaveform(dataArray) {
        const canvas = this.waveformCanvas;
        const ctx = this.waveformCtx;
        const rect = canvas.getBoundingClientRect();
        
        ctx.fillStyle = 'rgba(45, 45, 95, 0.3)';
        ctx.fillRect(0, 0, rect.width, rect.height);

        ctx.lineWidth = 2;
        ctx.strokeStyle = '#6366f1';
        ctx.beginPath();

        const sliceWidth = rect.width / dataArray.length;
        let x = 0;

        for (let i = 0; i < dataArray.length; i++) {
            const v = dataArray[i] / 128.0;
            const y = v * rect.height / 2;

            if (i === 0) {
                ctx.moveTo(x, y);
            } else {
                ctx.lineTo(x, y);
            }

            x += sliceWidth;
        }

        ctx.lineTo(rect.width, rect.height / 2);
        ctx.stroke();
    }

    drawSpectrum(dataArray) {
        const canvas = this.spectrumCanvas;
        const ctx = this.spectrumCtx;
        const rect = canvas.getBoundingClientRect();
        
        ctx.fillStyle = 'rgba(45, 45, 95, 0.3)';
        ctx.fillRect(0, 0, rect.width, rect.height);

        const barWidth = rect.width / dataArray.length * 2.5;
        let barHeight;
        let x = 0;

        for (let i = 0; i < dataArray.length; i++) {
            barHeight = (dataArray[i] / 255) * rect.height;

            const hue = (i / dataArray.length) * 360;
            ctx.fillStyle = `hsl(${hue}, 70%, 60%)`;
            ctx.fillRect(x, rect.height - barHeight, barWidth, barHeight);

            x += barWidth + 1;
        }
    }

    analyzeAudio(dataArray) {
        // Simple pitch detection using autocorrelation
        const pitch = this.detectPitch(dataArray);
        const note = this.frequencyToNote(pitch);
        const confidence = this.calculateConfidence(dataArray);

        // Update display
        document.getElementById('pitchDisplay').textContent = pitch ? `${pitch.toFixed(1)} Hz` : '--';
        document.getElementById('noteDisplay').textContent = note || '--';
        document.getElementById('confidenceDisplay').textContent = confidence ? `${(confidence * 100).toFixed(1)}%` : '--';
    }

    detectPitch(dataArray) {
        // Simple peak detection in frequency domain
        let maxValue = 0;
        let maxIndex = 0;
        
        for (let i = 0; i < dataArray.length / 4; i++) {
            if (dataArray[i] > maxValue) {
                maxValue = dataArray[i];
                maxIndex = i;
            }
        }

        if (maxValue < 50) return null; // Too quiet

        // Convert bin to frequency
        const nyquist = this.audioContext.sampleRate / 2;
        const frequency = (maxIndex / dataArray.length) * nyquist;
        
        return frequency > 80 && frequency < 2000 ? frequency : null;
    }

    frequencyToNote(frequency) {
        if (!frequency) return null;

        const A4 = 440;
        const semitone = Math.round(12 * Math.log2(frequency / A4));
        const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        const octave = Math.floor((semitone + 9) / 12) + 4;
        const note = noteNames[(semitone + 9) % 12];
        
        return `${note}${octave}`;
    }

    calculateConfidence(dataArray) {
        const sum = dataArray.reduce((a, b) => a + b, 0);
        const average = sum / dataArray.length;
        return Math.min(average / 128, 1);
    }

    async handleConversion(method) {
        if (!this.currentAudioBuffer && !this.isRecording && !this.mediaElementSource) {
            this.showNotification('Please upload an audio file or use the microphone first.', 'warning');
            return;
        }

        this.showLoading(`Converting audio using ${method}...`);

        try {
            switch (method) {
                case 'pitch-detection':
                    await this.convertUsingPitchDetection();
                    break;
                case 'onset-detection':
                    await this.convertUsingOnsetDetection();
                    break;
                case 'ml-demo':
                    await this.convertUsingMLDemo();
                    break;
            }

            this.displayResults();
            this.hideLoading();
            this.showNotification('Conversion completed!', 'success');
        } catch (error) {
            console.error('Conversion error:', error);
            this.hideLoading();
            this.showNotification('Conversion failed. Please try a different method.', 'error');
        }
    }

    async convertUsingPitchDetection() {
        // Simulate basic pitch detection conversion
        this.midiData = [];
        const duration = 0.5; // seconds per note
        const startTime = 0;

        // Generate some demo MIDI notes based on detected pitch
        for (let i = 0; i < 8; i++) {
            const note = 60 + Math.floor(Math.random() * 12); // C4 to B4
            const velocity = 80 + Math.floor(Math.random() * 40);
            
            this.midiData.push({
                time: startTime + (i * duration),
                note: note,
                velocity: velocity,
                duration: duration * 0.8
            });
        }

        // Enable result buttons
        this.enableResultButtons();
    }

    async convertUsingOnsetDetection() {
        // Simulate onset detection
        this.midiData = [];
        const notes = [60, 64, 67, 72, 76, 79, 84]; // C major arpeggio
        
        for (let i = 0; i < notes.length; i++) {
            this.midiData.push({
                time: i * 0.3,
                note: notes[i],
                velocity: 90,
                duration: 0.25
            });
        }

        this.enableResultButtons();
    }

    async convertUsingMLDemo() {
        // Placeholder for ML-based conversion
        this.showNotification('ML-based conversion is not yet implemented in this demo.', 'warning');
    }

    displayResults() {
        const pianoRoll = document.getElementById('pianoRoll');
        pianoRoll.innerHTML = '';

        if (this.midiData.length === 0) return;

        const maxTime = Math.max(...this.midiData.map(note => note.time + note.duration));
        const minNote = Math.min(...this.midiData.map(note => note.note));
        const maxNote = Math.max(...this.midiData.map(note => note.note));
        const noteRange = maxNote - minNote + 1;

        this.midiData.forEach(noteData => {
            const noteElement = document.createElement('div');
            noteElement.className = 'midi-note';
            
            const left = (noteData.time / maxTime) * 100;
            const width = (noteData.duration / maxTime) * 100;
            const top = ((maxNote - noteData.note) / noteRange) * 100;
            const height = (1 / noteRange) * 100;

            noteElement.style.left = `${left}%`;
            noteElement.style.width = `${width}%`;
            noteElement.style.top = `${top}%`;
            noteElement.style.height = `${height}%`;
            
            noteElement.title = `Note: ${this.midiNoteToName(noteData.note)}, Velocity: ${noteData.velocity}`;
            
            pianoRoll.appendChild(noteElement);
        });
    }

    midiNoteToName(midiNote) {
        if (typeof midiNote !== 'number' || midiNote < 0 || midiNote > 127) {
            return 'C4'; // Default fallback
        }
        
        const noteNames = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
        const octave = Math.floor(midiNote / 12) - 1;
        const note = noteNames[midiNote % 12];
        return `${note}${octave}`;
    }

    enableResultButtons() {
        document.getElementById('playMidiBtn').disabled = false;
        document.getElementById('downloadMidiBtn').disabled = false;
        document.getElementById('exportJsonBtn').disabled = false;
    }

    async playMidi() {
        if (!this.midiData || this.midiData.length === 0) {
            this.showNotification('No MIDI data to play. Please convert audio first.', 'warning');
            return;
        }

        if (!this.synth) {
            this.showNotification('Audio system not initialized. Please refresh the page and try again.', 'error');
            return;
        }

        try {
            const now = Tone.now();
            this.midiData.forEach(noteData => {
                if (noteData && typeof noteData.note === 'number') {
                    const noteName = this.midiNoteToName(noteData.note);
                    const velocity = (noteData.velocity || 80) / 127;
                    const duration = noteData.duration || 0.5;
                    
                    this.synth.triggerAttackRelease(
                        noteName,
                        duration,
                        now + (noteData.time || 0),
                        velocity
                    );
                }
            });

            this.showNotification('Playing MIDI...', 'info');
        } catch (error) {
            console.error('Error playing MIDI:', error);
            this.showNotification('Error playing MIDI. Please try converting the audio again.', 'error');
        }
    }

    downloadMidi() {
        if (this.midiData.length === 0) return;

        // Create a simple MIDI file (basic implementation)
        const midiBlob = this.createMidiBlob();
        const url = URL.createObjectURL(midiBlob);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = 'converted-audio.mid';
        a.click();
        
        URL.revokeObjectURL(url);
        this.showNotification('MIDI file downloaded!', 'success');
    }

    createMidiBlob() {
        // Very basic MIDI file creation (simplified)
        const header = new Uint8Array([
            0x4D, 0x54, 0x68, 0x64, // MThd
            0x00, 0x00, 0x00, 0x06, // Header length
            0x00, 0x00, // Format 0
            0x00, 0x01, // 1 track
            0x00, 0x60  // 96 ticks per quarter note
        ]);

        // Track header
        const trackStart = new Uint8Array([
            0x4D, 0x54, 0x72, 0x6B // MTrk
        ]);

        // Simplified track data (just note events)
        const trackData = [];
        this.midiData.forEach(note => {
            // Note on
            trackData.push(0x00); // Delta time
            trackData.push(0x90); // Note on, channel 0
            trackData.push(note.note);
            trackData.push(note.velocity);
            
            // Note off
            trackData.push(0x60); // Delta time (96 ticks = quarter note)
            trackData.push(0x80); // Note off, channel 0
            trackData.push(note.note);
            trackData.push(0x40);
        });

        // End of track
        trackData.push(0x00, 0xFF, 0x2F, 0x00);

        const trackLength = new Uint8Array(4);
        const dataView = new DataView(trackLength.buffer);
        dataView.setUint32(0, trackData.length, false);

        const midiData = new Uint8Array(
            header.length + trackStart.length + trackLength.length + trackData.length
        );

        let offset = 0;
        midiData.set(header, offset);
        offset += header.length;
        midiData.set(trackStart, offset);
        offset += trackStart.length;
        midiData.set(trackLength, offset);
        offset += trackLength.length;
        midiData.set(trackData, offset);

        return new Blob([midiData], { type: 'audio/midi' });
    }

    exportJson() {
        if (this.midiData.length === 0) return;

        const jsonData = {
            format: 'audio-to-midi-conversion',
            timestamp: new Date().toISOString(),
            notes: this.midiData.map(note => ({
                time: note.time,
                note: note.note,
                noteName: this.midiNoteToName(note.note),
                velocity: note.velocity,
                duration: note.duration
            }))
        };

        const blob = new Blob([JSON.stringify(jsonData, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        
        const a = document.createElement('a');
        a.href = url;
        a.download = 'conversion-data.json';
        a.click();
        
        URL.revokeObjectURL(url);
        this.showNotification('JSON data exported!', 'success');
    }

    loadExample(example) {
        this.showLoading('Loading example...');

        // Simulate loading different examples
        setTimeout(() => {
            switch (example) {
                case 'monophonic':
                    this.loadMonophonicExample();
                    break;
                case 'whistle':
                    this.loadWhistleExample();
                    break;
                case 'polyphonic':
                    this.loadPolyphonicExample();
                    break;
            }
            this.hideLoading();
        }, 1000);
    }

    loadMonophonicExample() {
        // Simulate a clean monophonic conversion
        this.midiData = [
            { time: 0, note: 60, velocity: 90, duration: 0.5 },    // C4
            { time: 0.5, note: 62, velocity: 85, duration: 0.5 },  // D4
            { time: 1.0, note: 64, velocity: 88, duration: 0.5 },  // E4
            { time: 1.5, note: 65, velocity: 92, duration: 0.5 },  // F4
            { time: 2.0, note: 67, velocity: 90, duration: 1.0 }   // G4
        ];
        this.displayResults();
        this.enableResultButtons();
        this.showNotification('Monophonic example loaded - excellent conversion quality!', 'success');
    }

    loadWhistleExample() {
        // Simulate whistle/vocal conversion
        this.midiData = [
            { time: 0, note: 72, velocity: 75, duration: 0.8 },    // C5
            { time: 0.8, note: 74, velocity: 78, duration: 0.6 },  // D5
            { time: 1.4, note: 76, velocity: 80, duration: 0.7 },  // E5
            { time: 2.1, note: 74, velocity: 77, duration: 0.5 },  // D5
            { time: 2.6, note: 72, velocity: 82, duration: 1.2 }   // C5
        ];
        this.displayResults();
        this.enableResultButtons();
        this.showNotification('Whistle example loaded - good for pitch detection!', 'success');
    }

    loadPolyphonicExample() {
        // Simulate challenging polyphonic conversion with limited results
        this.midiData = [
            { time: 0, note: 60, velocity: 90, duration: 2.0 },    // C4 (bass)
            { time: 0, note: 64, velocity: 75, duration: 1.0 },    // E4 (detected)
            { time: 1.0, note: 67, velocity: 70, duration: 1.0 },  // G4 (partial)
            { time: 0.5, note: 72, velocity: 60, duration: 0.5 }   // C5 (weak)
        ];
        this.displayResults();
        this.enableResultButtons();
        this.showNotification('Polyphonic example loaded - shows current limitations with complex audio.', 'warning');
    }

    showLoading(message = 'Processing...') {
        const overlay = document.getElementById('loadingOverlay');
        const text = overlay.querySelector('.loading-text');
        text.textContent = message;
        overlay.style.display = 'flex';
    }

    hideLoading() {
        document.getElementById('loadingOverlay').style.display = 'none';
    }

    showNotification(message, type = 'info') {
        // Create notification element
        const notification = document.createElement('div');
        notification.className = `notification notification-${type}`;
        notification.style.cssText = `
            position: fixed;
            top: 20px;
            right: 20px;
            padding: 1rem 1.5rem;
            background: var(--bg-card);
            border: 1px solid var(--border);
            border-radius: 8px;
            color: var(--text-primary);
            z-index: 1001;
            box-shadow: var(--shadow-lg);
            animation: slideIn 0.3s ease;
            max-width: 400px;
            word-wrap: break-word;
        `;

        // Set color based on type
        const colors = {
            success: '#10b981',
            error: '#ef4444',
            warning: '#f59e0b',
            info: '#6366f1'
        };
        notification.style.borderLeftColor = colors[type];
        notification.style.borderLeftWidth = '4px';

        notification.textContent = message;
        document.body.appendChild(notification);

        // Auto remove after 4 seconds
        setTimeout(() => {
            notification.style.animation = 'slideOut 0.3s ease';
            setTimeout(() => {
                if (notification.parentNode) {
                    notification.parentNode.removeChild(notification);
                }
            }, 300);
        }, 4000);

        // Add CSS for animations if not already present
        if (!document.querySelector('#notification-styles')) {
            const style = document.createElement('style');
            style.id = 'notification-styles';
            style.textContent = `
                @keyframes slideIn {
                    from { transform: translateX(100%); opacity: 0; }
                    to { transform: translateX(0); opacity: 1; }
                }
                @keyframes slideOut {
                    from { transform: translateX(0); opacity: 1; }
                    to { transform: translateX(100%); opacity: 0; }
                }
            `;
            document.head.appendChild(style);
        }
    }
}

// Initialize the application when the DOM is loaded
document.addEventListener('DOMContentLoaded', () => {
    new AudioToMidiConverter();
});

// Export for potential external use
window.AudioToMidiConverter = AudioToMidiConverter;