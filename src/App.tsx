import React, { useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { LazyMotion, MotionConfig } from 'framer-motion';

const loadMotionFeatures = () =>
  import('./lib/motionFeatures').then((mod) => mod.default);
import { HomePage } from './pages/HomePage';
import { AthletesPage, CoachesPage, TeamsPage } from './pages/DirectoryPages';
import {
  CampsEventsPage,
  CoachingJobsPage,
  CommitmentsPage,
  RecruitingNeedsPage,
  TransferPortalPage,
} from './pages/ActivityPages';
import { JoinPage, SignInPage } from './pages/AuthPages';
import { GenericInfoPage, PricingPage } from './pages/InfoPages';
import { RegisterPage } from './pages/RegisterPage';
import { OnboardingPage } from './pages/OnboardingPage';
import { DeskPage } from './pages/DeskPage';
import { PublicProfilePage } from './pages/PublicProfilePage';
import { PlatformHubPage } from './pages/PlatformHubPage';
import { AuthProvider } from './context/AuthContext';
import { ToastProvider } from './context/ToastContext';
import { RouteProgress } from './components/motion/RouteProgress';

const ScrollToTop: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);
  return null;
};

export const App: React.FC = () => {
  return (
    <MotionConfig reducedMotion="user">
      <LazyMotion features={loadMotionFeatures} strict>
        <AuthProvider>
          <ToastProvider>
            <BrowserRouter>
              <RouteProgress />
              <ScrollToTop />
              <Routes>
                <Route path="/" element={<HomePage />} />
                <Route path="/app/athletes" element={<AthletesPage />} />
                <Route path="/app/teams" element={<TeamsPage />} />
                <Route path="/app/coaches" element={<CoachesPage />} />
                <Route path="/app/commitments" element={<CommitmentsPage />} />
                <Route path="/app/recruiting-needs" element={<RecruitingNeedsPage />} />
                <Route path="/app/portal-announcements" element={<TransferPortalPage />} />
                <Route path="/app/job-openings" element={<CoachingJobsPage />} />
                <Route path="/app/events" element={<CampsEventsPage />} />
                <Route path="/app/events/map" element={<CampsEventsPage />} />
                <Route path="/join" element={<JoinPage />} />
                <Route path="/register" element={<RegisterPage />} />
                <Route path="/onboarding" element={<OnboardingPage />} />
                <Route path="/desk" element={<DeskPage />} />
                <Route path="/platform" element={<PlatformHubPage defaultTab="connect" />} />
                <Route path="/connect" element={<PlatformHubPage defaultTab="connect" />} />
                <Route path="/academy" element={<PlatformHubPage defaultTab="academy" />} />
                <Route path="/training" element={<PlatformHubPage defaultTab="training" />} />
                <Route path="/events" element={<PlatformHubPage defaultTab="events" />} />
                <Route path="/collect" element={<PlatformHubPage defaultTab="collect" />} />
                <Route path="/fantasy" element={<PlatformHubPage defaultTab="fantasy" />} />
                <Route path="/trust" element={<PlatformHubPage defaultTab="trust" />} />
                <Route path="/admin" element={<PlatformHubPage defaultTab="admin" />} />
                <Route path="/people" element={<AthletesPage />} />
                <Route path="/u/:username" element={<PublicProfilePage />} />
                <Route path="/signin" element={<SignInPage />} />
                <Route path="/app/account/plans/athletes" element={<PricingPage />} />
                <Route
                  path="/resources/recruiting-guide/*"
                  element={
                    <GenericInfoPage
                      title="College Sports Recruiting Guide"
                      subtitle="Step-by-step timelines, coach communication tips, and eligibility milestones across NCAA, NAIA, and Junior College."
                      body={[
                        'College recruiting begins with honest evaluation and consistent coach-verified exposure. Build a complete athlete profile with updated academic transcripts, verified measurables, and concise highlight reels.',
                        'Coaches across NCAA D1, D2, D3, NAIA, and Junior College rely on trusted evaluations from high school and club coaches to identify roster fits early.',
                        'Use Busy Players Commitments and Recruiting Needs to track active roster openings by graduation year and position.',
                      ]}
                    />
                  }
                />
                <Route
                  path="/app/company"
                  element={
                    <GenericInfoPage
                      title="About Busy Players"
                      subtitle="The social network connecting 1.5M+ athletes, 166.3K teams, and 176.7K coaches across 46 sports."
                      body={[
                        'Busy Players helps coaches promote their athletes and find the right next-level roster opportunities through trusted athletic relationships.',
                        'From high school and club travel programs to NCAA, NAIA, and Junior College staffs, Busy Players powers transparent communication across the entire athletic recruiting ecosystem.',
                      ]}
                    />
                  }
                />
                <Route
                  path="/support"
                  element={
                    <GenericInfoPage
                      title="Busy Players Support & Help Center"
                      subtitle="Questions about your athlete profile, coach verification, or team roster?"
                      body={[
                        'Coaches and athletes can manage team invitations, video highlights, and notification preferences directly inside their Busy Players account settings.',
                        'Need assistance verifying your program or updating commitment records? Sign in or create an account to reach our member support team.',
                      ]}
                    />
                  }
                />
                <Route
                  path="/policies/terms"
                  element={
                    <GenericInfoPage
                      title="Terms of Service & Privacy Policy"
                      subtitle="Busy Players community standards, data privacy protections, and athletic compliance guidelines."
                      body={[
                        'Busy Players respects student-athlete privacy and empowers coaches, athletes, and parents to control profile visibility and coach outreach preferences.',
                        'All athletic recruiting activity on Busy Players is structured to support transparent, coach-verified evaluation in alignment with collegiate recruiting rules.',
                      ]}
                    />
                  }
                />
                <Route path="*" element={<Navigate to="/" replace />} />
              </Routes>
            </BrowserRouter>
          </ToastProvider>
        </AuthProvider>
      </LazyMotion>
    </MotionConfig>
  );
};

export default App;
