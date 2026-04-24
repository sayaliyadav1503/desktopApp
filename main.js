const { app, BrowserWindow } = require('electron');
const path = require('path');

// This line executes your existing server.js
// It starts your SQLite connection and Express API on port 3000
require('./server.js'); 

let mainWindow;

function createWindow() {
    mainWindow = new BrowserWindow({
        width: 1200,
        height: 800,
        title: "Kho Kho Pro Management",
        icon: path.join(__dirname, 'public', 'favicon.ico'), // Optional: if you have an icon
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    // We give the Express server 1 second to start up before loading the URL
    setTimeout(() => {
        mainWindow.loadURL('http://localhost:3000');
    }, 1000);

    // Handle window closing
    mainWindow.on('closed', () => {
        mainWindow = null;
    });
}

// When Electron is ready, create the window
app.whenReady().then(createWindow);

// Quit when all windows are closed, except on macOS
app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});

app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
        createWindow();
    }
});