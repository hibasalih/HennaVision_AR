from __future__ import annotations

import io
import uuid
from pathlib import Path

import cv2
import numpy as np
from flask import Flask, jsonify, render_template, request, url_for
from PIL import Image, ImageOps, UnidentifiedImageError
from werkzeug.exceptions import RequestEntityTooLarge

BASE_DIR = Path(__file__).resolve().parent
GENERATED_DIR = BASE_DIR / "static" / "generated"
GENERATED_DIR.mkdir(parents=True, exist_ok=True)

app = Flask(__name__)
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024  # 8 MB, including multipart overhead

ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png"}
ALLOWED_IMAGE_FORMATS = {"JPEG", "PNG"}


def error_response(message: str, status_code: int):
    """Return upload errors in the same JSON shape expected by fetch()."""
    return jsonify({"error": message}), status_code


def crop_largest_face(image: np.ndarray) -> np.ndarray:
    """Crop around the largest detected face; use the full image if none is found."""
    cascade_path = Path(cv2.data.haarcascades) / "haarcascade_frontalface_default.xml"
    detector = cv2.CascadeClassifier(str(cascade_path))
    if detector.empty():
        return image

    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    faces = detector.detectMultiScale(
        gray, scaleFactor=1.1, minNeighbors=5, minSize=(40, 40)
    )
    if len(faces) == 0:
        return image

    x, y, width, height = max(faces, key=lambda face: int(face[2]) * int(face[3]))
    # Add a small margin so the crop includes some hair and surrounding detail.
    margin_x = int(width * 0.20)
    margin_y = int(height * 0.25)
    left = max(0, x - margin_x)
    top = max(0, y - margin_y)
    right = min(image.shape[1], x + width + margin_x)
    bottom = min(image.shape[0], y + height + margin_y)
    return image[top:bottom, left:right]


def make_henna_stencil(image: np.ndarray) -> np.ndarray:
    """Create a simple, high-contrast line stencil (not an AI henna model)."""
    gray = cv2.cvtColor(image, cv2.COLOR_RGB2GRAY)
    gray = cv2.createCLAHE(clipLimit=2.0, tileGridSize=(8, 8)).apply(gray)
    smooth = cv2.bilateralFilter(gray, d=7, sigmaColor=45, sigmaSpace=45)
    stencil = cv2.adaptiveThreshold(
        smooth,
        255,
        cv2.ADAPTIVE_THRESH_GAUSSIAN_C,
        cv2.THRESH_BINARY,
        31,
        7,
    )
    return stencil


@app.route("/")
def home():
    return render_template("index.html")


@app.route("/generate-portrait", methods=["POST"])
def generate_portrait():
    uploaded_file = request.files.get("portrait")
    if uploaded_file is None or not uploaded_file.filename:
        return error_response("Choose a JPG or PNG portrait to upload.", 400)

    original_name = Path(uploaded_file.filename).name
    if Path(original_name).suffix.lower() not in ALLOWED_EXTENSIONS:
        return error_response("Only JPG and PNG files are supported.", 400)

    try:
        image_bytes = uploaded_file.read()
        if not image_bytes:
            return error_response("The uploaded file is empty.", 400)

        # Check the actual decoded format instead of trusting the filename or MIME type.
        with Image.open(io.BytesIO(image_bytes)) as check_image:
            if check_image.format not in ALLOWED_IMAGE_FORMATS:
                return error_response("The file contents must be a JPG or PNG image.", 400)
            check_image.verify()

        with Image.open(io.BytesIO(image_bytes)) as source_image:
            source_image = ImageOps.exif_transpose(source_image).convert("RGB")
            image = np.asarray(source_image)
    except (UnidentifiedImageError, OSError, ValueError):
        return error_response("The uploaded file is not a valid JPG or PNG image.", 400)

    if image.size == 0 or image.shape[0] < 1 or image.shape[1] < 1:
        return error_response("The uploaded image could not be decoded.", 400)

    try:
        image = crop_largest_face(image)
        stencil = make_henna_stencil(image)
        output_name = f"henna_{uuid.uuid4().hex}.png"
        output_path = GENERATED_DIR / output_name
        if not cv2.imwrite(str(output_path), stencil):
            app.logger.error("OpenCV could not save generated image: %s", output_path)
            return error_response("The stencil could not be saved. Please try again.", 500)
    except cv2.error:
        app.logger.exception("Image processing failed")
        return error_response("The image could not be processed. Try another portrait.", 422)

    return jsonify({
    "success": True,
    "message": "Portrait stencil generated successfully",
    "image_url": url_for(
        "static",
        filename=f"generated/{output_name}"
    )
})


@app.errorhandler(RequestEntityTooLarge)
def handle_too_large(_error):
    return error_response("The upload is too large. Please choose an image smaller than 8 MB.", 413)


@app.errorhandler(500)
def handle_server_error(_error):
    app.logger.exception("Unexpected server error")
    return error_response("Something went wrong on the server. Please try again.", 500)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=5000, debug=True)
