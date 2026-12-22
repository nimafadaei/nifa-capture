// Webcam bubble shown on the page while recording.
navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 640 }, height: { ideal: 640 }, facingMode: 'user' }, audio: false })
  .then((s) => { document.getElementById('v').srcObject = s; })
  .catch(() => { document.getElementById('err').hidden = false; });
