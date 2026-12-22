# Decode Payloads with a Device Model

A device model describes a kind of sensor and carries the payload formatter —
the JavaScript a vendor publishes in its datasheet — that converts the
device's bytes into readings. Models are stored in the network server's
database and managed under **Models** in the console.

![Device models and the formatter editor](../screenshots/models.png)

## Create a Model

1. Go to **Models → New model** and give it an id.
2. Paste the vendor's formatter script.
3. Paste a sample frame from the same datasheet.
4. Press **Test decode**. The test runs the script in the editor rather than
   the stored one, so a change can be verified before it reaches a fleet.
5. Save only once the output is correct. A script that does not compile is
   rejected at save time with the parser's message.

## Assign the Model to a Device

Go to **Devices → a device → Settings → Device model** and choose it. The
device's readings appear in its console panel.

Changing or deleting a model affects new uplinks only — stored readings retain
whatever decoded them, so history is not rewritten when a formatter is
corrected.

## Know What the Network Actually Decoded

Devices with no model still function: they join, they report, and their frames
are stored and displayed as hex. A model determines how bytes are interpreted,
not whether the network accepts them.

A formatter that stops working is otherwise invisible — devices appear healthy
while every frame from them is stored undecoded — so the **Models** page also
reports what the server actually decoded, and names the models whose script
failed to compile together with the compiler's message.

You have a working decoder when the device panel shows named readings instead
of hex. When something refuses, [read the event log](06-read-the-event-log.md).
