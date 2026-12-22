# Register a device

Register the device's credentials once; the device joins by itself when it
next transmits.

## Register in the console

1. Go to **Devices → Add device**.
2. Enter the DevEUI and AppKey from the device label (a JoinEUI is optional —
   see below).
3. Save. The console passes the credentials to the network server's
   provisioning API, which validates and stores them.

The device can join as soon as it appears in the list. It shows as **Offline /
Not joined** until it transmits — for a device on its first power-up, that is
the join procedure beginning, not a fault.

![Devices](../screenshots/devices.png)

## Keys go in and never come out

No endpoint returns an AppKey, a session key or a device's credentials, and
the console never asks for them back. That is the correct behaviour for a
dashboard that may be open on a shared screen, and it is why there is no
"copy key" control.

## Register over the API

To provision from a script or another system, call the API directly. It also
accepts ABP, per-device radio limits, groups, operator attributes and a
position:

```sh
curl -X POST http://127.0.0.1:8091/api/v1/devices \
  -H "Authorization: Bearer $NS_API_TOKEN" -H 'Content-Type: application/json' \
  -d '{"dev_eui":"AABBCCDDEEFF0011","app_key":"2B7E151628AED2A6ABF7158809CF4F3C","name":"Boiler sensor","group":"Plant room"}'
```

`join_eui` is optional and behaves as a wildcard when omitted: it is stored as
all zeros, which the join path accepts against any JoinEUI. Set it to have the
network refuse joins presented on a different JoinEUI. Creating over an
existing DevEUI is rejected rather than applied, because an upsert would let a
mistyped DevEUI silently overwrite a live device's keys; `PUT` is the method
that means replace.

## Read the device page

Opening a device shows the network's current view of it: the session and frame
counters, data rate and TX power, whether ADR is active, the last RSSI and
SNR, when it last reported, battery and link margin if it has answered a
DevStatusReq, and any downlink waiting for its next window.

Two values are easy to misread. A battery of **255** means the device cannot
report a level, not that it is full. A device shown as **Offline** has simply
not transmitted recently, which for an hourly sensor is expected rather than a
fault.

The device has registered when its state changes to online after it joins. To
see readings instead of hex bytes, give it a model — see
[Decode payloads with a device model](05-decode-payloads.md).
