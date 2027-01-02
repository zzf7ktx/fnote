type MidiNoteHandler = (midi: number, velocity: number) => void;
type MidiDevicesHandler = (deviceNames: string[]) => void;

class WebMidiInputManager {
  private access: MIDIAccess | null = null;
  private onNoteOn: MidiNoteHandler | null = null;
  private onDevicesChange: MidiDevicesHandler | null = null;

  public isSupported(): boolean {
    return typeof navigator !== "undefined" && typeof navigator.requestMIDIAccess === "function";
  }

  public isConnected(): boolean {
    return this.access !== null;
  }

  private getDeviceNames(): string[] {
    if (!this.access) return [];
    const names: string[] = [];
    this.access.inputs.forEach((input) => {
      if (input.state === "disconnected") return;
      names.push(input.name?.trim() || `MIDI Device ${input.id}`);
    });
    return names;
  }

  private bindInputs(): void {
    if (!this.access) return;
    this.access.inputs.forEach((input) => {
      input.onmidimessage = (ev: MIDIMessageEvent) => {
        const data = ev.data;
        if (!data || data.length < 3) return;
        const status = data[0] & 0xf0;
        const rawMidi = data[1];
        const velocity = data[2];
        if (status === 0x90 && velocity > 0) {
          const midi = Math.max(36, Math.min(108, rawMidi));
          this.onNoteOn?.(midi, velocity);
        }
      };
    });
  }

  public async connect(
    onNoteOn: MidiNoteHandler,
    onDevicesChange?: MidiDevicesHandler
  ): Promise<string[]> {
    if (!this.isSupported()) {
      throw new Error("Web MIDI is not supported in this browser/runtime.");
    }
    this.onNoteOn = onNoteOn;
    this.onDevicesChange = onDevicesChange ?? null;

    let activeAccess = this.access;
    if (!activeAccess) {
      activeAccess = await navigator.requestMIDIAccess();
      this.access = activeAccess;
    }

    this.bindInputs();
    activeAccess.onstatechange = () => {
      this.bindInputs();
      this.onDevicesChange?.(this.getDeviceNames());
    };

    const names = this.getDeviceNames();
    this.onDevicesChange?.(names);
    return names;
  }

  public disconnect(): void {
    if (this.access) {
      this.access.inputs.forEach((input) => {
        input.onmidimessage = null;
      });
      this.access.onstatechange = null;
      this.access = null;
    }
    this.onNoteOn = null;
    this.onDevicesChange = null;
  }
}

export const midiInput = new WebMidiInputManager();
