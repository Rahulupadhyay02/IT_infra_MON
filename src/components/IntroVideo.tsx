import React, { useEffect, useState, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth';
import { homeFor } from '../data/access';
import { Volume2, VolumeX } from 'lucide-react';
import introVideo from '../assets/videos/intro.mp4';

const IntroVideo: React.FC = () => {
  const navigate = useNavigate();
  const videoRef = useRef<HTMLVideoElement>(null);
  const { user, role, loading } = useAuth();
  const [isMuted, setIsMuted] = useState(true);

  useEffect(() => {
    if (loading) return;
    if (user) {
      navigate(homeFor(role), { replace: true });
      return;
    }
    try {
      if (localStorage.getItem('introSeen')) navigate('/auth', { replace: true });
    } catch { /* Browser storage may be disabled. */ }
  }, [loading, navigate, role, user]);

  const handleSkip = () => {
    videoRef.current?.pause();
    try {
      localStorage.setItem('introSeen', 'true');
    } catch { /* Skipping still works without storage. */ }
    navigate('/auth', { replace: true });
  };

  const handleToggleMute = () => {
    if (videoRef.current) {
      videoRef.current.muted = !videoRef.current.muted;
      setIsMuted(videoRef.current.muted);
    }
  };

  if (loading || user) return null;

  return (
    <div className="fixed inset-0 bg-black z-50">
      <video
        ref={videoRef}
        className="w-full h-full object-cover"
        autoPlay
        muted
        onEnded={handleSkip}
        playsInline
      >
        <source src={introVideo} type="video/mp4" />
        Your browser does not support the video tag.
      </video>

      <div className="absolute bottom-8 right-8 flex gap-3">
        <button
          onClick={handleToggleMute}
          className="bg-black bg-opacity-50 text-white p-3 rounded-lg hover:bg-opacity-70 transition-all duration-200"
        >
          {isMuted ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
        </button>
        <button
          onClick={handleSkip}
          className="bg-black bg-opacity-50 text-white px-6 py-3 rounded-lg hover:bg-opacity-70 transition-all duration-200 font-medium"
        >
          Skip
        </button>
      </div>
    </div>
  );
};

export default IntroVideo;
