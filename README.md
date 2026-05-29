# Outgunned
MADE WITH AI

A fast-paced, competitive 2D top-down tactical multiplayer shooter built using modern web technologies. The game features real-time networking, territory control gameplay (Domination mode), character class specializations, and a robust respawn loop.

---

## ✨ Features

* **Real-Time Multiplayer:** Full player movement, aiming, and combat synchronization handled via WebSockets with minimal latency.
* **Tactical Respawn System:** Upon elimination, players enter a 10-second tactical countdown queue with an on-screen visual timer before redeploying.
* **Classes & Loadouts:** Choose your faction (Blue vs. Red), select your specialization (Assault or Juggernaut with dynamic speed and armor modifiers), and pick your weapon (Pistol, Rifle, Machine Gun, or Sniper) featuring unique fire rates, fire modes (semi/burst/auto), and ammo capacities.
* **Territory Control:** A dynamic capture zone mechanics system (Point A) that awards victory points to the controlling team over time.
* **Advanced Raycasting & Core Physics:** Immediate server-side hitscan raycasting, wall collision mapping, and dynamic screen damage overlay tracking.
* **Interactive Escape Menu:** Full pause overlay with frosted-glass CSS styling, real-time mouse sensitivity range slider adjustment, and graceful match abandonment logic.

---

## 🛠 Tech Stack

* **Frontend:** HTML5 Canvas (high-performance 2D graphics rendering), CSS3 (UI layout and blur filters), JavaScript (Modern ES6+).
* **Backend:** Node.js, Express (static file hosting and server routing).
* **Network Engine:** Socket.io (bi-directional event-driven communication).

* 🚀 Installation and Setup Guide

* Before you begin, ensure you have Node.js installed on your computer.

You can download the latest stable version from the official website: nodejs.org

To verify your installation, open your terminal/command prompt and run:

  Bash
    node -v
    npm -v

Step 1: Download the Project
If you have Git installed, clone the repository using your terminal:

  Bash
    git clone https://github.com/your-username/your-repository-name.git
    cd your-repository-name    
Alternatively, download the project as a .ZIP file from GitHub, extract it, and open your terminal inside the extracted folder.

Step 2: Install Required Dependencies
The game relies on express for serving files and socket.io for handling real-time multiplayer networking. Install them by running:

  Bash
    npm install
(This will read your package.json file and automatically download the correct versions into a node_modules folder).

Step 3: Start the Game Server
Launch the Node.js backend server with the following command:

  Bash
    node index.js
You should see a message in your terminal indicating that the server is active, for example:
Tactical server running on port 3000   

🎮 How to Play and Test Multiplayer
Open your web browser and navigate to: http://localhost:3000

Choose your team, class, and weapon, then click "Start Game".

To test the multiplayer features: Open a second browser window (or an Incognito/Private tab) and go to the same address: http://localhost:3000.
