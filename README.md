# HennaVision AR

HennaVision AR is a Flask web app prototype for exploring henna motifs, arranging a custom design on a hand canvas, and previewing a motif over a live camera view with browser-based hand tracking.

## Features

- Browse the included mandala, flower, leaves, and peacock motifs.
- Create a hand design by adding, positioning, resizing, rotating, and removing motifs.
- Download a custom canvas design as a PNG.
- Preview a selected motif on the palm or a finger using the camera and hand landmarks.
- Generate a high-contrast portrait stencil through a Flask image-processing endpoint.

## Requirements

- Python 3
- A webcam and a browser that supports camera access for the AR preview
- Internet access when loading the hand-tracking library and model

## Run locally

### Windows PowerShell

From the project directory:

```powershell
py -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python app.py
```

### macOS or Linux

```bash
python3 -m venv venv
source venv/bin/activate
python -m pip install -r requirements.txt
python app.py
```

Open [http://127.0.0.1:5000](http://127.0.0.1:5000) in your browser. Allow camera access when prompted to use AR Try-On. Camera access requires `localhost` or HTTPS.

## Portrait stencil endpoint

The Flask server provides `POST /generate-portrait`. Send a multipart form upload using the field name `portrait`. JPG and PNG images are supported; requests are limited to 8 MB. The endpoint detects and crops the largest face when possible, converts the crop (or the full image when no face is detected) into a high-contrast line stencil, and returns JSON containing an `image_url`. Generated images are saved under `static/generated/`.

This endpoint is available on the server; the current page does not include a portrait-upload control.

## Project structure

```text
app.py                  Flask routes and portrait image processing
requirements.txt        Python dependencies
templates/
  index.html            Main application page
static/
  css/style.css         Application styles
  js/app.js             Gallery, design studio, and camera preview
  images/               Hand canvas image
  motifs/               Henna motif images
  generated/            Generated portrait stencils
```

## Notes

- The camera preview overlays a design on the live video; it is a browser-based prototype, not a native AR application.
- Hand tracking loads MediaPipe and its model from external hosts at runtime, so those resources must be reachable for tracking to work.
