import type { Metadata } from 'next';
import './game.css';
import GameHostClient from './GameHostClient';

export const metadata: Metadata = {
  title: 'EmmyTechooooo! | Emmytech OS',
};

export default function GamePage() {
  return <GameHostClient />;
}
