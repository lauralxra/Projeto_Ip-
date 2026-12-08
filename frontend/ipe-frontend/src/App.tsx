//import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import TelaLogin from './TelaLogin';
import TelaRecuperarSenha from './TelaRecuperarSenha';
import TelaRedefinirSenha from './TelaRedefinirSenha';
import TelaConfirmarEmail from './TelaConfirmarEmail';
import TelaDashboard from './TelaDashboard';
import TelaNucleos from './TelaNucleos';
import TelaIndicadores from './TelaIndicadores';
import TelaUsuarios from './TelaUsuarios';
import TelaProgramas from './TelaProgramas';
import TelaHistorico from './TelaHistorico';
import { lerUsuarioSessao } from './routes/sessao';
import RotaProtegida from './routes';

function RotaHistoricoProtegida() {
  const usuario = lerUsuarioSessao();

  if (!usuario) return <Navigate to="/login" replace />;
  if (
    usuario.perfil !== 'ADMINISTRADOR' &&
    usuario.perfil !== 'EQUIPE_GESTAO'
  ) {
    return <Navigate to="/dashboard" replace />;
  }

  return <TelaHistorico />;
}

export default function App() {
  return (
    <BrowserRouter>
      <Routes>
        {/* rota inicial */}
        <Route path="/" element={<Navigate to="/login" replace />} />

        <Route path="/login" element={<TelaLogin />} />
        <Route path="/cadastro" element={<Navigate to="/login" replace />} />

        <Route path="/recuperar-senha" element={<TelaRecuperarSenha />} />
        <Route path="/redefinir-senha" element={<TelaRedefinirSenha />} />
        <Route path="/confirmar-email" element={<TelaConfirmarEmail />} />

        {/* Rotas internas: exigem sessão válida (sem token, volta ao login) */}
        <Route element={<RotaProtegida />}>
          <Route path="/dashboard" element={<TelaDashboard />} />
          <Route path="/nucleos" element={<TelaNucleos />} />
          <Route path="/programas" element={<TelaProgramas />} />
          <Route
            path="/programas/arquivados"
            element={<TelaProgramas modoInicial="ARQUIVADO" />}
          />
          <Route path="/indicadores" element={<TelaIndicadores />} />
          <Route path="/historico" element={<RotaHistoricoProtegida />} />
          <Route path="/usuarios" element={<TelaUsuarios />} />
        </Route>

        {/* caso a URL não exista */}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    </BrowserRouter>
  );
}
