import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "./index.css";
import { AuthProvider } from "./lib/auth";
import Layout from "./components/Layout";
import Login from "./pages/Login";
import Home from "./pages/Home";
import Account from "./pages/Account";
import Admin from "./pages/Admin";
import AdminCampaign from "./pages/AdminCampaign";
import Campaign from "./pages/Campaign";
import CampaignSettings from "./pages/CampaignSettings";
import Homebrew from "./pages/Homebrew";
import Encounters from "./pages/Encounters";
import Fate from "./pages/Fate";
import Cockpit from "./pages/Cockpit";
import Play from "./pages/Play";
import RandomCharacter from "./pages/RandomCharacter";
import Combat from "./pages/Combat";
import Maps from "./pages/Maps";
import CharacterView from "./pages/CharacterView";
import LevelUp from "./pages/LevelUp";
import PlaySheet from "./pages/PlaySheet";
import Builder from "./pages/builder/Builder";

const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: 1 } } });

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter basename={import.meta.env.BASE_URL}>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route element={<Layout />}>
              <Route index element={<Home />} />
              <Route path="account" element={<Account />} />
              <Route path="campaign/:id" element={<Campaign />} />
              <Route path="campaign/:id/settings" element={<CampaignSettings />} />
              <Route path="campaign/:id/homebrew" element={<Homebrew />} />
              <Route path="campaign/:id/encounters" element={<Encounters />} />
              <Route path="campaign/:id/fate" element={<Fate />} />
              <Route path="campaign/:id/cockpit" element={<Cockpit />} />
              <Route path="campaign/:id/play" element={<Play />} />
              <Route path="campaign/:id/random" element={<RandomCharacter />} />
              <Route path="campaign/:id/combat/:eid" element={<Combat />} />
              <Route path="campaign/:id/maps" element={<Maps />} />
              <Route path="character/:id" element={<CharacterView />} />
              <Route path="character/:id/build" element={<Builder />} />
              <Route path="character/:id/level-up" element={<LevelUp />} />
              <Route path="character/:id/play" element={<PlaySheet />} />
              <Route path="admin" element={<Admin />} />
              <Route path="admin/campaign/:id" element={<AdminCampaign />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </StrictMode>,
);
