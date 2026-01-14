// Bingo Server for Deno Deploy
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// Game State
interface Player {
  id: string;
  name: string;
  phone: string;
  socket: WebSocket;
  boardType: string;
  stake: number;
  isAdmin: boolean;
  connectedAt: Date;
}

interface GameState {
  players: Map<string, Player>;
  adminSocket: WebSocket | null;
  drawnNumbers: number[];
  gameActive: boolean;
  gameType: string;
  totalDrawn: number;
}

const gameState: GameState = {
  players: new Map(),
  adminSocket: null,
  drawnNumbers: [],
  gameActive: true,
  gameType: '75ball',
  totalDrawn: 0
};

// Board configuration
const boardConfigs = {
  '75ball': { range: 75, format: (n: number) => `BINGO${n}`.split('').map((l, i) => i < 5 ? `${l}-${n}` : '').filter(Boolean)[Math.floor((n-1)/15)] },
  '90ball': { range: 90, format: (n: number) => n.toString() },
  '30ball': { range: 30, format: (n: number) => n.toString() },
  '50ball': { range: 50, format: (n: number) => n.toString() },
  'pattern': { range: 75, format: (n: number) => `BINGO${n}`.split('').map((l, i) => i < 5 ? `${l}-${n}` : '').filter(Boolean)[Math.floor((n-1)/15)] },
  'coverall': { range: 90, format: (n: number) => n.toString() }
};

function generateUniqueNumber(range: number): number {
  if (gameState.drawnNumbers.length >= range) {
    return 0; // All numbers drawn
  }
  
  let number: number;
  do {
    number = Math.floor(Math.random() * range) + 1;
  } while (gameState.drawnNumbers.includes(number));
  
  return number;
}

function broadcastToPlayers(message: object) {
  const data = JSON.stringify(message);
  gameState.players.forEach(player => {
    if (player.socket.readyState === WebSocket.OPEN) {
      player.socket.send(data);
    }
  });
}

function broadcastToAll(message: object) {
  const data = JSON.stringify(message);
  gameState.players.forEach(player => {
    if (player.socket.readyState === WebSocket.OPEN) {
      player.socket.send(data);
    }
  });
  
  if (gameState.adminSocket && gameState.adminSocket.readyState === WebSocket.OPEN) {
    gameState.adminSocket.send(data);
  }
}

function handleWebSocket(socket: WebSocket, request: Request) {
  const playerId = crypto.randomUUID();
  const url = new URL(request.url);
  const isAdminRequest = url.searchParams.get('admin') === 'true';
  
  console.log(`New connection: ${playerId} (admin: ${isAdminRequest})`);
  
  // Add to players map
  gameState.players.set(playerId, {
    id: playerId,
    name: 'Guest',
    phone: '',
    socket,
    boardType: '75ball',
    stake: 25,
    isAdmin: false,
    connectedAt: new Date()
  });
  
  // Send initial game state
  socket.send(JSON.stringify({
    type: 'game_state',
    gameType: gameState.gameType,
    drawnNumbers: gameState.drawnNumbers,
    totalDrawn: gameState.totalDrawn,
    playerCount: gameState.players.size
  }));
  
  // Update admin about new player
  if (gameState.adminSocket && gameState.adminSocket.readyState === WebSocket.OPEN) {
    gameState.adminSocket.send(JSON.stringify({
      type: 'player_count',
      count: gameState.players.size
    }));
  }
  
  socket.onopen = () => {
    console.log(`Socket opened: ${playerId}`);
  };
  
  socket.onmessage = (event) => {
    try {
      const data = JSON.parse(event.data);
      
      switch (data.type) {
        case 'admin_login':
          handleAdminLogin(playerId, data.password, socket);
          break;
          
        case 'draw_number':
          handleDrawNumber(playerId);
          break;
          
        case 'reset_game':
          handleResetGame(playerId);
          break;
          
        case 'broadcast_message':
          handleBroadcastMessage(playerId, data.message);
          break;
          
        case 'player_win':
          handlePlayerWin(playerId, data);
          break;
          
        case 'update_player':
          handleUpdatePlayer(playerId, data);
          break;
          
        case 'get_game_state':
          handleGetGameState(playerId);
          break;
          
        case 'admin_logout':
          handleAdminLogout(playerId);
          break;
      }
    } catch (error) {
      console.error('Error handling message:', error);
      socket.send(JSON.stringify({
        type: 'error',
        message: 'Invalid message format'
      }));
    }
  };
  
  socket.onclose = () => {
    console.log(`Socket closed: ${playerId}`);
    gameState.players.delete(playerId);
    
    // Update admin about player count
    if (gameState.adminSocket && gameState.adminSocket.readyState === WebSocket.OPEN) {
      gameState.adminSocket.send(JSON.stringify({
        type: 'player_count',
        count: gameState.players.size
      }));
    }
  };
  
  socket.onerror = (error) => {
    console.error(`Socket error for ${playerId}:`, error);
  };
}

function handleAdminLogin(playerId: string, password: string, socket: WebSocket) {
  const player = gameState.players.get(playerId);
  if (!player) return;
  
  if (password === 'asse2123') {
    player.isAdmin = true;
    gameState.adminSocket = socket;
    
    socket.send(JSON.stringify({
      type: 'login_response',
      success: true,
      message: 'Admin login successful'
    }));
    
    console.log(`Admin logged in: ${playerId}`);
  } else {
    socket.send(JSON.stringify({
      type: 'login_response',
      success: false,
      message: 'Invalid password'
    }));
  }
}

function handleDrawNumber(requesterId: string) {
  const requester = gameState.players.get(requesterId);
  if (!requester || !requester.isAdmin) {
    console.log(`Unauthorized draw attempt by ${requesterId}`);
    return;
  }
  
  const config = boardConfigs[gameState.gameType as keyof typeof boardConfigs];
  if (!config) {
    console.error(`Unknown game type: ${gameState.gameType}`);
    return;
  }
  
  const number = generateUniqueNumber(config.range);
  if (number === 0) {
    // All numbers drawn
    broadcastToAll({
      type: 'game_complete',
      message: 'All numbers have been drawn!'
    });
    return;
  }
  
  gameState.drawnNumbers.push(number);
  gameState.totalDrawn++;
  
  const displayNumber = config.format(number);
  
  // Broadcast to all players
  broadcastToPlayers({
    type: 'number_drawn',
    number,
    display: displayNumber,
    totalDrawn: gameState.totalDrawn,
    gameType: gameState.gameType
  });
  
  // Update admin
  if (gameState.adminSocket && gameState.adminSocket.readyState === WebSocket.OPEN) {
    gameState.adminSocket.send(JSON.stringify({
      type: 'number_drawn_admin',
      number,
      display: displayNumber,
      totalDrawn: gameState.totalDrawn,
      drawnNumbers: gameState.drawnNumbers
    }));
  }
  
  console.log(`Number drawn: ${number} (${displayNumber}) by admin ${requesterId}`);
}

function handleResetGame(requesterId: string) {
  const requester = gameState.players.get(requesterId);
  if (!requester || !requester.isAdmin) {
    console.log(`Unauthorized reset attempt by ${requesterId}`);
    return;
  }
  
  gameState.drawnNumbers = [];
  gameState.totalDrawn = 0;
  
  broadcastToAll({
    type: 'game_reset',
    message: 'Game has been reset'
  });
  
  console.log(`Game reset by admin ${requesterId}`);
}

function handleBroadcastMessage(requesterId: string, message: string) {
  const requester = gameState.players.get(requesterId);
  if (!requester || !requester.isAdmin) {
    console.log(`Unauthorized broadcast attempt by ${requesterId}`);
    return;
  }
  
  broadcastToPlayers({
    type: 'admin_message',
    message,
    timestamp: new Date().toISOString()
  });
  
  console.log(`Broadcast message from admin ${requesterId}: ${message}`);
}

function handlePlayerWin(playerId: string, data: any) {
  const player = gameState.players.get(playerId);
  if (!player) return;
  
  console.log(`Player win: ${player.name} won with ${data.amount} for pattern ${data.pattern}`);
  
  // Broadcast win to all players
  broadcastToAll({
    type: 'player_win_broadcast',
    playerName: player.name,
    pattern: data.pattern,
    amount: data.amount,
    timestamp: new Date().toISOString()
  });
}

function handleUpdatePlayer(playerId: string, data: any) {
  const player = gameState.players.get(playerId);
  if (!player) return;
  
  player.name = data.name || player.name;
  player.phone = data.phone || player.phone;
  player.boardType = data.boardType || player.boardType;
  player.stake = data.stake || player.stake;
}

function handleGetGameState(playerId: string) {
  const player = gameState.players.get(playerId);
  if (!player) return;
  
  player.socket.send(JSON.stringify({
    type: 'game_state_full',
    gameType: gameState.gameType,
    drawnNumbers: gameState.drawnNumbers,
    totalDrawn: gameState.totalDrawn,
    playerCount: gameState.players.size,
    gameActive: gameState.gameActive
  }));
}

function handleAdminLogout(playerId: string) {
  const player = gameState.players.get(playerId);
  if (!player) return;
  
  player.isAdmin = false;
  if (gameState.adminSocket === player.socket) {
    gameState.adminSocket = null;
  }
  
  console.log(`Admin logged out: ${playerId}`);
}

// HTTP Server with WebSocket upgrade
async function handler(request: Request): Promise<Response> {
  const url = new URL(request.url);
  
  // WebSocket endpoint
  if (url.pathname === '/ws' && request.headers.get('upgrade') === 'websocket') {
    const { socket, response } = Deno.upgradeWebSocket(request);
    handleWebSocket(socket, request);
    return response;
  }
  
  // Health check endpoint
  if (url.pathname === '/health') {
    return new Response(JSON.stringify({
      status: 'ok',
      players: gameState.players.size,
      drawnNumbers: gameState.drawnNumbers.length,
      gameActive: gameState.gameActive
    }), {
      headers: { 'Content-Type': 'application/json' }
    });
  }
  
  // Admin stats endpoint
  if (url.pathname === '/admin/stats' && url.searchParams.get('password') === 'asse2123') {
    const stats = {
      players: Array.from(gameState.players.values()).map(p => ({
        id: p.id,
        name: p.name,
        phone: p.phone,
        boardType: p.boardType,
        stake: p.stake,
        connectedAt: p.connectedAt,
        isAdmin: p.isAdmin
      })),
      gameState: {
        gameType: gameState.gameType,
        drawnNumbers: gameState.drawnNumbers,
        totalDrawn: gameState.totalDrawn,
        gameActive: gameState.gameActive
      }
    };
    
    return new Response(JSON.stringify(stats), {
      headers: { 'Content-Type': 'application/json' }
    });
  }
  
  // Default response
  return new Response('Bingo Server Running', { status: 200 });
}

// Start server
const port = parseInt(Deno.env.get('PORT') || '8000');
console.log(`Bingo Server starting on port ${port}`);
serve(handler, { port });