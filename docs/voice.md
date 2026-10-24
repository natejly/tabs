# Voice

The voice thread is a separate, lightweight conversation with the same agent and the same memory, kept apart from the main chat. When you ask something quick, it answers you right there in voice. When you ask for real work, it posts a task into the main chat and keeps talking with you while the main chat does the work. When that work finishes, voice gets a short summary it can read out to you, and the main chat never sees the back-and-forth of your voice call.

The hands-free panel sits in the chat. Its settings button changes the live voice (speed, voice, how long a pause ends a turn) and those settings are what the call uses. A quick question is answered on the voice thread. Real work is one line in the main chat, `Task from voice: …`, and the main agent does it. The voice thread then reads a short summary.

Speech defaults to a conversational 160 words per minute. macOS `say -r` is words per minute. OpenAI `speed` 1.0 is slower than that, so the default speed is scaled up to the same rate. Playback uses the sample rate in the WAV header, and the next sentence is fetched while the current one plays.
