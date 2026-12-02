
/* =====================================
   HENNAVISION AR
   Main JavaScript Application
===================================== */

// GLOBAL VARIABLES

let selectedDesign = "mandala";
let cameraStream = null;
let arImage = null;
let arImageName = null;
let arDesignType = "motif";
let arTargetRegion = "palm";
let arPlacement = { x: 0.5, y: 0.5, size: 0.28 };
let arSizeMultiplier = 1;
let arPointerMode = null;
let arPointerStart = null;
let handLandmarker = null;
let handTrackingFrame = null;
let lastDetectionTime = 0;
let arTrackingActive = false;
let arHandDetected = false;

const arCanvas = document.getElementById("arCanvas");
const arContext = arCanvas ? arCanvas.getContext("2d") : null;

let canvasMotifs = [];
let selectedMotifIndex = -1;

let isDragging = false;
let isResizing = false;
let isRotating = false;

let rotationStartAngle = 0;
let originalRotation = 0;

let dragOffsetX = 0;
let dragOffsetY = 0;

let resizeStartX = 0;
let resizeStartY = 0;
let originalWidth = 0;
let originalHeight = 0;


// CANVAS SETUP

const designCanvas = document.getElementById("designCanvas");

const designContext = designCanvas
    ? designCanvas.getContext("2d")
    : null;


// =====================================
// 1. PAGE NAVIGATION
// =====================================

function showPage(pageId) {

    document.querySelectorAll(".page").forEach(page => {
        page.classList.remove("active");
    });

    const page = document.getElementById(pageId);

    if (page) {
        page.classList.add("active");
    }

    if (pageId === "studio") {
        renderDesign();
    }
}


// =====================================
// 2. GALLERY DESIGN SELECTION
// =====================================

function selectDesign(designName) {

    selectedDesign = designName;
    arDesignType = "motif";
    const regionSelect = document.getElementById("arTargetRegion");
    if (regionSelect) regionSelect.disabled = false;
    loadARDesign();

    showPage("ar");

    const status = document.getElementById("arStatus");

    if (status) {
        status.textContent =
            "Selected design: " + designName +
            ". Start the camera to continue.";
    }
}

function loadARDesign() {
    if (!arCanvas) return;
    arDesignType = "motif";
    const image = new Image();
    image.onload = () => {
        arImage = image;
        arImageName = selectedDesign;
        drawAROverlay();
    };
    image.onerror = () => {
        arImage = null;
        const status = document.getElementById("arStatus");
        if (status) status.textContent = `Could not load the ${selectedDesign} motif.`;
        drawAROverlay();
    };
    image.src = `/static/motifs/${encodeURIComponent(selectedDesign)}.png`;
}

function resizeARCanvas() {
    if (!arCanvas) return;
    const rect = arCanvas.getBoundingClientRect();
    const ratio = window.devicePixelRatio || 1;
    arCanvas.width = Math.round(rect.width * ratio);
    arCanvas.height = Math.round(rect.height * ratio);
    drawAROverlay();
}

function drawAROverlay() {
    if (!arCanvas || !arContext) return;
    const width = arCanvas.clientWidth;
    const height = arCanvas.clientHeight;
    const ratio = window.devicePixelRatio || 1;
    arContext.setTransform(ratio, 0, 0, ratio, 0, 0);
    arContext.clearRect(0, 0, width, height);
    if (!arImage || !arImage.complete) return;

    const drawWidth = width * arPlacement.size;
    const drawHeight = drawWidth * (arImage.naturalHeight / arImage.naturalWidth);
    const x = arPlacement.x * width - drawWidth / 2;
    const y = arPlacement.y * height - drawHeight / 2;
    arContext.save();
    arContext.globalAlpha = 0.82;
    arContext.translate(arPlacement.x * width, arPlacement.y * height);
    arContext.rotate(arPlacement.rotation || 0);
    arContext.drawImage(arImage, -drawWidth / 2, -drawHeight / 2, drawWidth, drawHeight);
    arContext.restore();

    if (!arHandDetected) {
        // A small corner grip makes the manual resize affordance visible.
        arContext.beginPath();
        arContext.arc(x + drawWidth, y + drawHeight, 9, 0, Math.PI * 2);
        arContext.fillStyle = "#fffaf2";
        arContext.fill();
        arContext.lineWidth = 2;
        arContext.strokeStyle = "#7b4933";
        arContext.stroke();
    }
}

async function initializeHandTracker() {
    if (handLandmarker) return handLandmarker;
    let visionModule;
    let visionPackageUrl = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3";
    const packageUrls = [
        visionPackageUrl,
        "https://unpkg.com/@mediapipe/tasks-vision@1.2.3"
    ];
    for (const packageUrl of packageUrls) {
        try {
            visionModule = await import(`${packageUrl}/vision_bundle.mjs`);
            visionPackageUrl = packageUrl;
            break;
        } catch (_error) {
            // Try the alternate CDN before reporting a network loading error.
        }
    }
    if (!visionModule) {
        throw new Error("Could not download the hand tracking library. Check your internet connection and allow jsDelivr or unpkg.");
    }
    const { FilesetResolver, HandLandmarker } = visionModule;
    const vision = await FilesetResolver.forVisionTasks(
        `${visionPackageUrl}/wasm`
    );
    handLandmarker = await HandLandmarker.createFromOptions(vision, {
        baseOptions: {
            modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
        },
        runningMode: "VIDEO",
        numHands: 1,
        minHandDetectionConfidence: 0.55,
        minHandPresenceConfidence: 0.5,
        minTrackingConfidence: 0.5
    });
    return handLandmarker;
}

function landmarkToPreviewPoint(landmark, video) {
    const canvasWidth = arCanvas.clientWidth;
    const canvasHeight = arCanvas.clientHeight;
    const scale = Math.max(canvasWidth / video.videoWidth, canvasHeight / video.videoHeight);
    const renderedWidth = video.videoWidth * scale;
    const renderedHeight = video.videoHeight * scale;
    return {
        x: (landmark.x * renderedWidth + (canvasWidth - renderedWidth) / 2) / canvasWidth,
        y: (landmark.y * renderedHeight + (canvasHeight - renderedHeight) / 2) / canvasHeight
    };
}

function trackHandFrame(video, status) {
    if (!arTrackingActive || !handLandmarker || video.readyState < 2) return;
    const now = performance.now();
    if (now - lastDetectionTime > 75 && video.currentTime !== trackHandFrame.lastVideoTime) {
        lastDetectionTime = now;
        trackHandFrame.lastVideoTime = video.currentTime;
        try {
            const result = handLandmarker.detectForVideo(video, now);
            const landmarks = result.landmarks && result.landmarks[0];
            if (landmarks) {
                // Average the wrist and palm knuckles for a stable design anchor.
                const palmIndices = [0, 5, 9, 13, 17];
                const points = palmIndices.map(index => landmarkToPreviewPoint(landmarks[index], video));
                const center = points.reduce((sum, point) => ({ x: sum.x + point.x / points.length, y: sum.y + point.y / points.length }), { x: 0, y: 0 });
                const indexMcp = landmarkToPreviewPoint(landmarks[5], video);
                const pinkyMcp = landmarkToPreviewPoint(landmarks[17], video);
                const wrist = landmarkToPreviewPoint(landmarks[0], video);
                const middleMcp = landmarkToPreviewPoint(landmarks[9], video);
                const palmWidth = Math.hypot(indexMcp.x - pinkyMcp.x, indexMcp.y - pinkyMcp.y);
                const fingerLandmarks = {
                    thumb: [2, 4],
                    index: [5, 8],
                    middle: [9, 12],
                    ring: [13, 16],
                    little: [17, 20]
                };
                const selectedFinger = fingerLandmarks[arTargetRegion];
                const fingerStart = selectedFinger
                    ? landmarkToPreviewPoint(landmarks[selectedFinger[0]], video)
                    : null;
                const handTip = arDesignType === "fullHand"
                    ? landmarkToPreviewPoint(landmarks[12], video)
                    : selectedFinger
                        ? landmarkToPreviewPoint(landmarks[selectedFinger[1]], video)
                        : middleMcp;
                const anchor = arDesignType === "fullHand"
                    ? { x: (wrist.x + handTip.x) / 2, y: (wrist.y + handTip.y) / 2 }
                    : selectedFinger
                        ? { x: (fingerStart.x + handTip.x) / 2, y: (fingerStart.y + handTip.y) / 2 }
                        : center;
                const angleStart = selectedFinger && arDesignType !== "fullHand" ? fingerStart : wrist;
                const angle = Math.atan2(handTip.y - angleStart.y, handTip.x - angleStart.x) + Math.PI / 2;
                const fingerLength = selectedFinger
                    ? Math.hypot(handTip.x - fingerStart.x, handTip.y - fingerStart.y)
                    : 0;
                const imageAspect = arImage.naturalHeight / arImage.naturalWidth;
                const regionSize = arDesignType === "fullHand"
                    ? palmWidth * 1.75
                    : selectedFinger
                        ? Math.min(fingerLength * 0.72 / imageAspect, palmWidth * 0.28)
                        : palmWidth * 1.35;
                const targetSize = Math.max(0.04, Math.min(0.75, regionSize * arSizeMultiplier));
                // Smooth motion to reduce small frame-to-frame landmark jitter.
                arPlacement.x = arHandDetected ? arPlacement.x * 0.65 + anchor.x * 0.35 : anchor.x;
                arPlacement.y = arHandDetected ? arPlacement.y * 0.65 + anchor.y * 0.35 : anchor.y;
                arPlacement.size = arHandDetected ? arPlacement.size * 0.65 + targetSize * 0.35 : Math.max(0.1, Math.min(0.75, targetSize));
                arPlacement.rotation = angle;
                arHandDetected = true;
                status.textContent = "Hand detected. The design is following your palm.";
            } else if (arHandDetected) {
                arHandDetected = false;
                arPlacement.rotation = 0;
                status.textContent = "Hand not detected. Show your palm to the camera.";
            }
            drawAROverlay();
        } catch (error) {
            arTrackingActive = false;
            status.textContent = `Hand tracking stopped: ${error.message}`;
        }
    }
    if (arTrackingActive) handTrackingFrame = requestAnimationFrame(() => trackHandFrame(video, status));
}

function getARPointerPosition(event) {
    const rect = arCanvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
}

if (arCanvas) {
    arCanvas.addEventListener("pointerdown", event => {
        if (!arImage) return;
        const point = getARPointerPosition(event);
        const width = arCanvas.clientWidth;
        const height = arCanvas.clientHeight;
        const imageWidth = width * arPlacement.size;
        const imageHeight = imageWidth * (arImage.naturalHeight / arImage.naturalWidth);
        const left = arPlacement.x * width - imageWidth / 2;
        const top = arPlacement.y * height - imageHeight / 2;
        const gripDistance = Math.hypot(point.x - (left + imageWidth), point.y - (top + imageHeight));
        if (gripDistance < 22) arPointerMode = "resize";
        else if (point.x >= left && point.x <= left + imageWidth && point.y >= top && point.y <= top + imageHeight) arPointerMode = "drag";
        else return;
        arPointerStart = {
            pointerX: point.x,
            pointerY: point.y,
            placementX: arPlacement.x,
            placementY: arPlacement.y,
            size: arPlacement.size
        };
        arCanvas.setPointerCapture(event.pointerId);
        event.preventDefault();
    });

    arCanvas.addEventListener("pointermove", event => {
        if (!arPointerMode || !arPointerStart) return;
        const point = getARPointerPosition(event);
        if (arPointerMode === "drag") {
            arPlacement.x = Math.max(0, Math.min(1, arPointerStart.placementX + (point.x - arPointerStart.pointerX) / arCanvas.clientWidth));
            arPlacement.y = Math.max(0, Math.min(1, arPointerStart.placementY + (point.y - arPointerStart.pointerY) / arCanvas.clientHeight));
        } else {
            const change = ((point.x - arPointerStart.pointerX) + (point.y - arPointerStart.pointerY)) / (2 * arCanvas.clientWidth);
            arPlacement.size = Math.max(0.1, Math.min(0.75, arPointerStart.size + change));
        }
        drawAROverlay();
    });

    const endARPointer = () => { arPointerMode = null; arPointerStart = null; };
    arCanvas.addEventListener("pointerup", endARPointer);
    arCanvas.addEventListener("pointercancel", endARPointer);
    window.addEventListener("resize", resizeARCanvas);
    if ("ResizeObserver" in window) new ResizeObserver(resizeARCanvas).observe(arCanvas);
    loadARDesign();
    resizeARCanvas();
}


// =====================================
// 3. CAMERA FUNCTIONS
// =====================================

async function startAR() {

    const video = document.getElementById("cameraVideo");
    const status = document.getElementById("arStatus");

    try {

        if (cameraStream) {
            cameraStream.getTracks().forEach(track => track.stop());
            cameraStream = null;
        }

        if (!navigator.mediaDevices ||
            !navigator.mediaDevices.getUserMedia) {

            throw new Error(
                "Camera access requires localhost or HTTPS."
            );
        }

        cameraStream = await navigator.mediaDevices.getUserMedia({
            video: {
                facingMode: "user"
            },
            audio: false
        });

        video.srcObject = cameraStream;

        await video.play();

        if (arImageName !== selectedDesign) loadARDesign();
        resizeARCanvas();
        status.textContent = "Loading hand tracking…";
        await initializeHandTracker();
        arHandDetected = false;
        arTrackingActive = true;
        trackHandFrame.lastVideoTime = -1;
        trackHandFrame(video, status);

    } catch (error) {

        arTrackingActive = false;
        if (cameraStream) {
            cameraStream.getTracks().forEach(track => track.stop());
            cameraStream = null;
        }
        video.srcObject = null;

        status.textContent =
            "AR setup error: " + error.message;
    }
}


function stopAR() {

    arTrackingActive = false;
    if (handTrackingFrame) {
        cancelAnimationFrame(handTrackingFrame);
        handTrackingFrame = null;
    }

    if (cameraStream) {

        cameraStream.getTracks().forEach(track => {
            track.stop();
        });

        cameraStream = null;
    }

    const video = document.getElementById("cameraVideo");

    if (video) {
        video.srcObject = null;
    }

    drawAROverlay();

    const status = document.getElementById("arStatus");

    if (status) {
        status.textContent = "Camera stopped.";
    }
}


// =====================================
// 4. ADD HENNA MOTIFS
// =====================================

function addMotif(motifName) {

    const image = new Image();

    image.onload = function () {

        canvasMotifs.push({

            name: motifName,
            image: image,

           x: 160,
y: 300,

width: 100,
height: 100,

            rotation: 0
        });

        selectedMotifIndex = canvasMotifs.length - 1;

        syncMotifControls();
        renderDesign();
    };

    image.onerror = function () {

        alert("Could not load " + motifName + ".png");
    };

    image.src = "/static/motifs/" + motifName + ".png";
}


// =====================================
// 5. DRAW HAND TEMPLATE
// =====================================

function drawHand(ctx, x, y, scale, mirror, label) {

    ctx.save();

    ctx.translate(x, y);

    if (mirror) {

        ctx.translate(340 * scale, 0);
        ctx.scale(-scale, scale);

    } else {

        ctx.scale(scale, scale);
    }

    ctx.beginPath();

    ctx.moveTo(120, 450);
    ctx.lineTo(110, 350);

    // Thumb

    ctx.quadraticCurveTo(85, 325, 55, 300);
    ctx.quadraticCurveTo(15, 270, 35, 240);
    ctx.quadraticCurveTo(55, 215, 80, 245);
    ctx.lineTo(115, 275);

    // Index finger

    ctx.lineTo(105, 165);
    ctx.quadraticCurveTo(100, 105, 125, 100);
    ctx.quadraticCurveTo(155, 95, 155, 145);
    ctx.lineTo(165, 250);

    // Middle finger

    ctx.lineTo(165, 95);
    ctx.quadraticCurveTo(165, 35, 195, 35);
    ctx.quadraticCurveTo(225, 35, 225, 95);
    ctx.lineTo(225, 250);

    // Ring finger

    ctx.lineTo(235, 125);
    ctx.quadraticCurveTo(235, 75, 265, 80);
    ctx.quadraticCurveTo(295, 85, 290, 140);
    ctx.lineTo(280, 265);

    // Little finger

    ctx.lineTo(300, 180);
    ctx.quadraticCurveTo(310, 145, 335, 160);
    ctx.quadraticCurveTo(360, 180, 345, 225);
    ctx.lineTo(315, 320);

    // Palm and wrist

    ctx.quadraticCurveTo(320, 370, 295, 450);

    ctx.closePath();

    ctx.fillStyle = "#fffaf2";
    ctx.fill();

    ctx.strokeStyle = "#986d50";
    ctx.lineWidth = 3;

    ctx.stroke();

    ctx.restore();

    // Hand label

    ctx.fillStyle = "#643d2d";
    ctx.font = "bold 18px Arial";
    ctx.textAlign = "center";

    ctx.fillText(
        label,
        x + 170 * scale,
        y + 475 * scale
    );
}


// =====================================
// 6. RENDER BOTH HANDS AND MOTIFS
// =====================================

function renderDesign() {

    if (!designContext) return;

    designContext.clearRect(
        0,
        0,
        designCanvas.width,
        designCanvas.height
    );

    canvasMotifs.forEach((motif, index) => {

        designContext.save();

        const centerX = motif.x + motif.width / 2;
        const centerY = motif.y + motif.height / 2;

        designContext.translate(centerX, centerY);
        designContext.rotate(motif.rotation || 0);

        designContext.drawImage(
            motif.image,
            -motif.width / 2,
            -motif.height / 2,
            motif.width,
            motif.height
        );

        designContext.restore();

        if (index === selectedMotifIndex) {

            // Selection border
            designContext.strokeStyle = "#9b6846";
            designContext.lineWidth = 2;

            designContext.strokeRect(
                motif.x,
                motif.y,
                motif.width,
                motif.height
            );

            // Resize handle
            designContext.fillStyle = "#7b4933";

            designContext.fillRect(
                motif.x + motif.width - 7,
                motif.y + motif.height - 7,
                14,
                14
            );

            // Rotation handle connector
            const handleX = motif.x + motif.width / 2;
            const handleY = motif.y - 25;

            designContext.beginPath();
            designContext.moveTo(handleX, motif.y);
            designContext.lineTo(handleX, handleY);
            designContext.stroke();

            // Rotation handle
            designContext.beginPath();

            designContext.arc(
                handleX,
                handleY,
                9,
                0,
                Math.PI * 2
            );

            designContext.fillStyle = "#b77b50";
            designContext.fill();

            designContext.strokeStyle = "#ffffff";
            designContext.stroke();
        }
    });
}


// =====================================
// 7. DELETE SELECTED MOTIF
// =====================================

function deleteMotif() {

    if (selectedMotifIndex === -1) return;

    canvasMotifs.splice(selectedMotifIndex, 1);

    selectedMotifIndex = -1;

    renderDesign();
}


// =====================================
// 8. SAVE DESIGN AS PNG
// =====================================

function saveDesign() {

    if (!designCanvas) return;

    const link = document.createElement("a");

    link.download = "my-henna-design.png";

    link.href = designCanvas.toDataURL("image/png");

    link.click();
}

function previewDesignInAR() {
    if (!designCanvas || canvasMotifs.length === 0) {
        alert("Add at least one motif to your hand design first.");
        return;
    }

    const savedSelection = selectedMotifIndex;
    selectedMotifIndex = -1;
    renderDesign();
    const designDataUrl = designCanvas.toDataURL("image/png");
    selectedMotifIndex = savedSelection;
    renderDesign();

    selectedDesign = "studio-design";
    arDesignType = "fullHand";
    const regionSelect = document.getElementById("arTargetRegion");
    if (regionSelect) regionSelect.disabled = true;
    arImageName = "studio-design";
    arPlacement.rotation = 0;
    arHandDetected = false;
    arImage = new Image();
    arImage.onload = drawAROverlay;
    arImage.src = designDataUrl;
    showPage("ar");
    const status = document.getElementById("arStatus");
    if (status) {
        status.textContent = cameraStream
            ? "Full-hand studio design loaded. Show your hand to preview it."
            : "Full-hand studio design loaded. Start the camera to preview it on your hand.";
    }
}

function adjustARSize(value) {
    arSizeMultiplier = Number(value);
    const valueLabel = document.getElementById("arSizeValue");
    if (valueLabel) valueLabel.textContent = `${Math.round(arSizeMultiplier * 100)}%`;
    drawAROverlay();
}

function setARTargetRegion(region) {
    arTargetRegion = region;
    arHandDetected = false;
    if (arDesignType === "fullHand") return;
    const status = document.getElementById("arStatus");
    const labels = { palm: "palm", thumb: "thumb", index: "index finger", middle: "middle finger", ring: "ring finger", little: "little finger" };
    if (status) status.textContent = `Show your hand. The selected motif will follow your ${labels[region] || "palm"}.`;
}

function placeSelectedMotif(region) {
    if (selectedMotifIndex < 0 || !canvasMotifs[selectedMotifIndex]) {
        alert("Select a motif on the hand first, then choose where to place it.");
        return;
    }

    const anchors = {
        thumb:  { x: 0.69, y: 0.36, size: 0.12, rotation: 0.38 },
        index:  { x: 0.63, y: 0.20, size: 0.095, rotation: 0.06 },
        middle: { x: 0.53, y: 0.17, size: 0.10, rotation: 0 },
        ring:   { x: 0.42, y: 0.20, size: 0.095, rotation: -0.05 },
        little: { x: 0.32, y: 0.28, size: 0.08, rotation: -0.18 },
        palm:   { x: 0.51, y: 0.53, size: 0.25, rotation: 0 }
    };
    const anchor = anchors[region];
    if (!anchor) return;
    const motif = canvasMotifs[selectedMotifIndex];
    const aspect = motif.image.naturalHeight / motif.image.naturalWidth;
    motif.width = designCanvas.width * anchor.size;
    motif.height = motif.width * aspect;
    motif.x = designCanvas.width * anchor.x - motif.width / 2;
    motif.y = designCanvas.height * anchor.y - motif.height / 2;
    motif.rotation = anchor.rotation;
    syncMotifControls();
    renderDesign();
}

function syncMotifControls() {
    const motif = canvasMotifs[selectedMotifIndex];
    if (!motif) return;
    const sizeSlider = document.getElementById("sizeSlider");
    const rotationSlider = document.getElementById("rotationSlider");
    const rotationValue = document.getElementById("rotationValue");
    if (sizeSlider) sizeSlider.value = Math.round(motif.width);
    const degrees = Math.round((motif.rotation || 0) * 180 / Math.PI);
    if (rotationSlider) rotationSlider.value = (degrees + 360) % 360;
    if (rotationValue) rotationValue.textContent = `${degrees}°`;
}

function changeMotifSize(value) {
    const motif = canvasMotifs[selectedMotifIndex];
    if (!motif) return;
    const newWidth = Number(value);
    const aspect = motif.height / motif.width;
    const centerX = motif.x + motif.width / 2;
    const centerY = motif.y + motif.height / 2;
    motif.width = newWidth;
    motif.height = newWidth * aspect;
    motif.x = centerX - motif.width / 2;
    motif.y = centerY - motif.height / 2;
    renderDesign();
}

function rotateMotif(value) {
    const motif = canvasMotifs[selectedMotifIndex];
    if (!motif) return;
    motif.rotation = Number(value) * Math.PI / 180;
    const rotationValue = document.getElementById("rotationValue");
    if (rotationValue) rotationValue.textContent = `${value}°`;
    renderDesign();
}


// =====================================
// 9. GET MOUSE / TOUCH POSITION
// =====================================

function getCanvasPosition(event) {

    const rect = designCanvas.getBoundingClientRect();

    return {

        x: (event.clientX - rect.left) *
            (designCanvas.width / rect.width),

        y: (event.clientY - rect.top) *
            (designCanvas.height / rect.height)
    };
}


// =====================================
// 10. SELECT, DRAG AND RESIZE MOTIFS
// =====================================


if (designCanvas) {

    designCanvas.addEventListener("pointerdown", function(event) {

        const pos = getCanvasPosition(event);

        selectedMotifIndex = -1;

        isDragging = false;
        isResizing = false;
        isRotating = false;

        for (let i = canvasMotifs.length - 1; i >= 0; i--) {

            const motif = canvasMotifs[i];

            const centerX = motif.x + motif.width / 2;
            const centerY = motif.y + motif.height / 2;

            // Check rotation handle
            const rotateX = centerX;
            const rotateY = motif.y - 25;

            const distance = Math.hypot(
                pos.x - rotateX,
                pos.y - rotateY
            );

            if (distance <= 15) {

                selectedMotifIndex = i;
                isRotating = true;

                rotationStartAngle = Math.atan2(
                    pos.y - centerY,
                    pos.x - centerX
                );

                originalRotation = motif.rotation || 0;

                break;
            }

            // Check resize handle
            const handleX = motif.x + motif.width;
            const handleY = motif.y + motif.height;

            if (
                Math.abs(pos.x - handleX) <= 14 &&
                Math.abs(pos.y - handleY) <= 14
            ) {

                selectedMotifIndex = i;
                isResizing = true;

                resizeStartX = pos.x;
                resizeStartY = pos.y;

                originalWidth = motif.width;
                originalHeight = motif.height;

                break;
            }

            // Select and drag motif
            if (
                pos.x >= motif.x &&
                pos.x <= motif.x + motif.width &&
                pos.y >= motif.y &&
                pos.y <= motif.y + motif.height
            ) {

                selectedMotifIndex = i;
                isDragging = true;

                dragOffsetX = pos.x - motif.x;
                dragOffsetY = pos.y - motif.y;

                break;
            }
        }

        if (selectedMotifIndex !== -1) {
            designCanvas.setPointerCapture(event.pointerId);
        }

        syncMotifControls();
        renderDesign();
    });


    designCanvas.addEventListener("pointermove", function(event) {

        if (selectedMotifIndex === -1) return;

        if (!isDragging && !isResizing && !isRotating) return;

        const pos = getCanvasPosition(event);

        const motif = canvasMotifs[selectedMotifIndex];

        // Rotate motif
        if (isRotating) {

            const centerX = motif.x + motif.width / 2;
            const centerY = motif.y + motif.height / 2;

            const currentAngle = Math.atan2(
                pos.y - centerY,
                pos.x - centerX
            );

            const angleDifference = Math.atan2(
                Math.sin(currentAngle - rotationStartAngle),
                Math.cos(currentAngle - rotationStartAngle)
            );

            motif.rotation = originalRotation + angleDifference;
        }

        // Resize motif
        else if (isResizing) {

            const difference = Math.max(
                pos.x - resizeStartX,
                pos.y - resizeStartY
            );

            const newSize = Math.max(
                30,
                originalWidth + difference
            );

            motif.width = newSize;

            motif.height =
                originalHeight * (newSize / originalWidth);
        }

        // Move motif
        else if (isDragging) {

            motif.x = pos.x - dragOffsetX;
            motif.y = pos.y - dragOffsetY;
        }

        renderDesign();
    });


    function stopEditing() {

        isDragging = false;
        isResizing = false;
        isRotating = false;
    }

    designCanvas.addEventListener("pointerup", stopEditing);
    designCanvas.addEventListener("pointercancel", stopEditing);
}


// =====================================
// 11. INITIALIZE DESIGN STUDIO
// =====================================

renderDesign();
