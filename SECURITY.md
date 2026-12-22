# Security Policy

## Reporting a Vulnerability

Please use GitHub's **Private Vulnerability Reporting**
(Security tab → "Report a vulnerability") on this repository.
Do not open public issues for security reports.

## Scope

ar-nodes is a set of JavaScript files that run in the visitor's browser;
the plugin registers no nodes and runs no code in the engine. The parts ask
the browser for the camera (image tracking), for an immersive-ar WebXR
session, and for the motion sensors, each only after the visitor's tap and
only on a secure context (HTTPS or localhost). Camera pictures and sensor
values stay in the page: nothing is sent anywhere. A recording is kept in
memory and saved only when the visitor presses the button, as a file on
their own device.

The tracking data (`image.data` of a `space` row) is loaded from the
address the page gives; serve it from your own origin. MindAR (bundled) runs its
detector in a Web Worker.

The host runtime that serves the files (the nonoha engine) has its own
threat model — see the security policy of the host project.

## Supported versions

Security fixes target the latest minor release.
