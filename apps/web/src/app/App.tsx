import { useEffect } from "react";
import HomePage from "@/pages/HomePage";
import { connectSocket, disconnectSocket } from "@/services/socket/socket";

export default function App() {
  useEffect(() => {
    connectSocket();
    return () => disconnectSocket();
  }, []);

  return <HomePage />;
}
