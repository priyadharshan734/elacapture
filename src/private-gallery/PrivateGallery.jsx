import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Heart,
  ImagePlus,
  LoaderCircle,
  LogOut,
  Trash2,
  X,
} from "lucide-react";
import { supabase, supabaseConfigured } from "../lib/supabase.js";

const bucketName = "client-galleries";
const whatsappUrl = `https://wa.me/918778250699?text=${encodeURIComponent("Hi Ela Capture, I need help accessing my private gallery.")}`;

const displayDate = (date) => {
  if (!date) return "";
  return new Date(`${date}T00:00:00`).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
};

const createSignedPhotoList = async (rows) => {
  if (rows.length === 0) return [];
  const { data: signedUrls, error } = await supabase.storage
    .from(bucketName)
    .createSignedUrls(rows.map((photo) => photo.storage_path), 3600);
  if (error) throw error;

  return rows.map((photo, index) => {
    const signed = signedUrls?.[index];
    if (!signed?.signedUrl) {
      throw new Error(`Could not load ${photo.original_name}. Please refresh the gallery.`);
    }
    return { ...photo, signedUrl: signed.signedUrl };
  });
};

const saveBlob = (blob, fileName) => {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

export function GalleryLoginPage() {
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (event) => {
    event.preventDefault();
    setError("");
    if (!supabaseConfigured || !supabase) {
      setError("Gallery access is not connected yet. Please contact the studio directly.");
      return;
    }
    if (identifier.trim().startsWith("+") && !/^\+[1-9]\d{7,14}$/.test(identifier.trim().replace(/[\s()-]/g, ""))) {
      setError("Enter your phone number with its country code, or use your gallery code.");
      return;
    }

    setLoading(true);
    try {
      const { data, error: loginError } = await supabase.functions.invoke("gallery-login", {
        body: { identifier: identifier.trim(), password },
      });
      if (loginError) {
        const status = loginError.context?.status;
        if (status === 401) throw new Error("Gallery code/phone or password is incorrect. Please try again.");
        if (status === 503) throw new Error("Gallery access is not configured yet. Please contact the studio directly.");
        throw new Error("Could not reach the gallery service. Please try again shortly.");
      }
      if (!data?.session?.access_token || !data?.session?.refresh_token) {
        throw new Error("Gallery code/phone or password is incorrect. Please try again.");
      }

      const { error: sessionError } = await supabase.auth.setSession({
        access_token: data.session.access_token,
        refresh_token: data.session.refresh_token,
      });
      if (sessionError) throw new Error("We could not open your gallery. Please try again.");
      window.location.hash = "#client-gallery";
    } catch (loginError) {
      setError(loginError instanceof Error
        ? loginError.message
        : "Gallery code/phone or password is incorrect. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="gallery-auth-page">
      <a className="gallery-back-link" href="#home"><ArrowLeft size={16} /> Back to Ela Capture</a>
      <section className="gallery-auth-card" aria-labelledby="gallery-login-title">
        <a className="gallery-auth-logo" href="#home" aria-label="Ela Capture home">
          <img src="/ela-capture-logo.png" alt="Ela Capture" />
        </a>
        <div className="gallery-ornament" aria-hidden="true"><span />✦<span /></div>
        <span className="eyebrow">A PRIVATE COLLECTION · ELA CAPTURE</span>
        <h1 id="gallery-login-title">Already Celebrated With Us?</h1>
        <p className="gallery-auth-subtitle">Your memories, just for you.</p>
        <form className="gallery-form" onSubmit={handleSubmit}>
          <label>
            GALLERY CODE OR PHONE NUMBER
            <input
              autoComplete="username"
              name="galleryIdentifier"
              onChange={(event) => setIdentifier(event.target.value)}
              placeholder="EC-ABCDE-12345 or +91..."
              required
              value={identifier}
            />
          </label>
          <label>
            PASSWORD
            <input
              autoComplete="current-password"
              name="galleryPassword"
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
              required
              type="password"
              value={password}
            />
          </label>
          {!supabaseConfigured && <p className="gallery-form-message is-error" role="status">Gallery access is not connected yet. Please contact the studio directly.</p>}
          {error && <p className="gallery-form-message is-error" role="alert">{error}</p>}
          <button className="button gallery-submit" disabled={loading} type="submit">
            {loading ? <LoaderCircle className="gallery-spinner" size={16} /> : null}
            {loading ? "OPENING YOUR GALLERY..." : "OPEN MY GALLERY"}
          </button>
        </form>
        <a className="gallery-whatsapp-link" href={whatsappUrl} rel="noreferrer" target="_blank">
          Forgot password? Contact us on WhatsApp
        </a>
        <a className="gallery-owner-link" href="#gallery-admin">Studio owner? Admin sign in</a>
      </section>
    </main>
  );
}

export function ClientGalleryPage() {
  const [gallery, setGallery] = useState(null);
  const [photos, setPhotos] = useState([]);
  const [favoriteIds, setFavoriteIds] = useState(() => new Set());
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [userId, setUserId] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState("");
  const [lightboxIndex, setLightboxIndex] = useState(-1);
  const touchStartX = useRef(null);

  useEffect(() => {
    let active = true;
    const loadGallery = async () => {
      if (!supabaseConfigured || !supabase) {
        setError("Gallery access is not connected yet. Please contact the studio directly.");
        setLoading(false);
        return;
      }

      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const session = sessionData.session;
      if (!session) {
        window.location.hash = "#gallery-login";
        return;
      }

      setUserId(session.user.id);
      const { data: ownGallery, error: galleryError } = await supabase
        .from("galleries")
        .select("id, client_name, event_title, event_date, expires_at")
        .eq("auth_user_id", session.user.id)
        .maybeSingle();
      if (galleryError) throw galleryError;
      if (!ownGallery) {
        setError("No active gallery is available for this account. Please contact the studio.");
        await supabase.auth.signOut();
        return;
      }

      const { data: photoRows, error: photoError } = await supabase
        .from("gallery_photos")
        .select("id, gallery_id, storage_path, original_name, created_at")
        .eq("gallery_id", ownGallery.id)
        .order("created_at", { ascending: true });
      if (photoError) throw photoError;
      const [signedPhotos, favoritesResult, selectionsResult] = await Promise.all([
        createSignedPhotoList(photoRows || []),
        supabase.from("gallery_favorites").select("photo_id").eq("gallery_id", ownGallery.id).eq("user_id", session.user.id),
        supabase.from("gallery_album_selections").select("photo_id").eq("gallery_id", ownGallery.id).eq("user_id", session.user.id),
      ]);
      if (favoritesResult.error) throw favoritesResult.error;
      if (selectionsResult.error) throw selectionsResult.error;

      if (active) {
        setGallery(ownGallery);
        setPhotos(signedPhotos);
        setFavoriteIds(new Set((favoritesResult.data || []).map((item) => item.photo_id)));
        setSelectedIds(new Set((selectionsResult.data || []).map((item) => item.photo_id)));
      }
    };

    loadGallery()
      .catch((loadError) => {
        if (active) setError(loadError instanceof Error ? loadError.message : "Could not load your gallery.");
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (lightboxIndex < 0) return undefined;
    document.body.classList.add("gallery-lightbox-open");
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setLightboxIndex(-1);
      if (event.key === "ArrowRight") setLightboxIndex((index) => (index + 1) % photos.length);
      if (event.key === "ArrowLeft") setLightboxIndex((index) => (index - 1 + photos.length) % photos.length);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.body.classList.remove("gallery-lightbox-open");
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [lightboxIndex, photos.length]);

  const toggleFavorite = async (photo) => {
    if (!gallery || !userId || busy) return;
    setBusy(`favorite-${photo.id}`);
    setError("");
    setStatus("");
    try {
      if (favoriteIds.has(photo.id)) {
        const { error: deleteError } = await supabase
          .from("gallery_favorites")
          .delete()
          .eq("gallery_id", gallery.id)
          .eq("photo_id", photo.id)
          .eq("user_id", userId);
        if (deleteError) throw deleteError;
        setFavoriteIds((current) => {
          const next = new Set(current);
          next.delete(photo.id);
          return next;
        });
      } else {
        const { error: insertError } = await supabase
          .from("gallery_favorites")
          .insert({ gallery_id: gallery.id, photo_id: photo.id, user_id: userId });
        if (insertError) throw insertError;
        setFavoriteIds((current) => new Set(current).add(photo.id));
      }
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not update this favourite.");
    } finally {
      setBusy("");
    }
  };

  const toggleAlbumSelection = async (photo) => {
    if (!gallery || !userId || busy) return;
    setBusy(`selection-${photo.id}`);
    setError("");
    setStatus("");
    try {
      if (selectedIds.has(photo.id)) {
        const { error: deleteError } = await supabase
          .from("gallery_album_selections")
          .delete()
          .eq("gallery_id", gallery.id)
          .eq("photo_id", photo.id)
          .eq("user_id", userId);
        if (deleteError) throw deleteError;
        setSelectedIds((current) => {
          const next = new Set(current);
          next.delete(photo.id);
          return next;
        });
      } else {
        const { error: insertError } = await supabase
          .from("gallery_album_selections")
          .insert({ gallery_id: gallery.id, photo_id: photo.id, user_id: userId });
        if (insertError) throw insertError;
        setSelectedIds((current) => new Set(current).add(photo.id));
      }
    } catch (actionError) {
      setError(actionError instanceof Error ? actionError.message : "Could not update your album selection.");
    } finally {
      setBusy("");
    }
  };

  const downloadPhoto = async (photo) => {
    setBusy(`download-${photo.id}`);
    setError("");
    try {
      const response = await fetch(photo.signedUrl);
      if (!response.ok) throw new Error(`Could not download ${photo.original_name}.`);
      saveBlob(await response.blob(), photo.original_name);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Could not download this photo.");
    } finally {
      setBusy("");
    }
  };

  const downloadAll = async () => {
    if (photos.length === 0 || busy) return;
    setBusy("zip");
    setError("");
    try {
      const { default: JSZip } = await import("jszip");
      const zip = new JSZip();
      await Promise.all(photos.map(async (photo, index) => {
        const response = await fetch(photo.signedUrl);
        if (!response.ok) throw new Error(`Could not download ${photo.original_name}.`);
        const name = photo.original_name || `ela-capture-${index + 1}.jpg`;
        zip.file(`${String(index + 1).padStart(4, "0")}-${name}`, await response.blob());
      }));
      const archive = await zip.generateAsync({ type: "blob" });
      const safeName = gallery.client_name.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase();
      saveBlob(archive, `${safeName || "ela-capture"}-gallery.zip`);
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : "Could not prepare your ZIP download.");
    } finally {
      setBusy("");
    }
  };

  const submitAlbumSelections = async () => {
    if (!gallery || selectedIds.size === 0 || busy) return;
    setBusy("submit");
    setError("");
    setStatus("");
    try {
      const { data, error: submitError } = await supabase
        .from("gallery_album_selections")
        .update({ submitted_at: new Date().toISOString() })
        .eq("gallery_id", gallery.id)
        .eq("user_id", userId)
        .select("photo_id");
      if (submitError) throw submitError;
      if (!data?.length) throw new Error("Select at least one photo before submitting.");
      setStatus(`Your ${data.length} album selection${data.length === 1 ? "" : "s"} have been sent to the studio.`);
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Could not submit your album selections.");
    } finally {
      setBusy("");
    }
  };

  const signOut = async () => {
    if (!supabase) {
      window.location.hash = "#gallery-login";
      return;
    }
    setBusy("logout");
    try {
      const { error: signOutError } = await supabase.auth.signOut();
      if (signOutError) throw signOutError;
      window.location.hash = "#gallery-login";
    } catch (signOutError) {
      setError(signOutError instanceof Error ? signOutError.message : "Could not log out.");
      setBusy("");
    }
  };

  if (loading) {
    return <main className="gallery-state-page"><LoaderCircle className="gallery-spinner" /><p>Opening your private gallery...</p></main>;
  }

  if (!gallery) {
    return (
      <main className="gallery-state-page">
        <a className="gallery-back-link" href="#home"><ArrowLeft size={16} /> Back to Ela Capture</a>
        <section className="gallery-state-card">
          <div className="gallery-ornament" aria-hidden="true"><span />✦<span /></div>
          <h1>Your gallery is private</h1>
          <p role={error ? "alert" : undefined}>{error || "Sign in to open your gallery."}</p>
          <a className="button" href="#gallery-login">BACK TO GALLERY LOGIN</a>
        </section>
      </main>
    );
  }

  const currentPhoto = photos[lightboxIndex];

  return (
    <main className="client-gallery-page">
      <header className="client-gallery-topbar">
        <a href="#home" aria-label="Ela Capture home"><img src="/ela-capture-logo.png" alt="Ela Capture" /></a>
        <button className="gallery-logout" disabled={busy === "logout"} onClick={signOut} type="button"><LogOut size={15} /> LOG OUT</button>
      </header>
      <section className="client-gallery-heading">
        <span className="eyebrow">A PRIVATE COLLECTION · ELA CAPTURE</span>
        <h1>{gallery.client_name}</h1>
        <p>{gallery.event_title} <span aria-hidden="true">·</span> {displayDate(gallery.event_date)}</p>
        <div className="gallery-heading-rule"><span />✦<span /></div>
      </section>
      <section className="client-gallery-content">
        <div className="client-gallery-toolbar">
          <div><h2>Your photographs</h2><p>{photos.length} carefully captured memories</p></div>
          <button className="button gallery-download-all" disabled={!photos.length || busy === "zip"} onClick={downloadAll} type="button">
            <Download size={15} /> {busy === "zip" ? "PREPARING ZIP..." : "DOWNLOAD ALL"}
          </button>
        </div>
        {error && <p className="gallery-inline-message is-error" role="alert">{error}</p>}
        {status && <p className="gallery-inline-message" role="status">{status}</p>}
        {photos.length === 0 ? (
          <div className="gallery-empty"><ImagePlus size={27} /><h3>Your photos are on their way</h3><p>The studio will add your finished photographs here soon.</p></div>
        ) : (
          <div className="client-gallery-grid">
            {photos.map((photo, index) => (
              <article className="client-gallery-photo" key={photo.id}>
                <button className="gallery-photo-open" onClick={() => setLightboxIndex(index)} type="button" aria-label={`View ${photo.original_name}`}>
                  <img alt={photo.original_name} loading="lazy" src={photo.signedUrl} />
                </button>
                <div className="gallery-photo-actions">
                  <button
                    className={`gallery-icon-button${favoriteIds.has(photo.id) ? " is-active" : ""}`}
                    aria-label={favoriteIds.has(photo.id) ? "Remove from favourites" : "Add to favourites"}
                    aria-pressed={favoriteIds.has(photo.id)}
                    disabled={busy === `favorite-${photo.id}`}
                    onClick={() => toggleFavorite(photo)}
                    type="button"
                  ><Heart fill={favoriteIds.has(photo.id) ? "currentColor" : "none"} size={17} /></button>
                  <button
                    className={`gallery-select-button${selectedIds.has(photo.id) ? " is-selected" : ""}`}
                    aria-pressed={selectedIds.has(photo.id)}
                    disabled={busy === `selection-${photo.id}`}
                    onClick={() => toggleAlbumSelection(photo)}
                    type="button"
                  ><Check size={14} /> {selectedIds.has(photo.id) ? "SELECTED" : "SELECT FOR ALBUM"}</button>
                  <button
                    className="gallery-icon-button"
                    aria-label={`Download ${photo.original_name}`}
                    disabled={busy === `download-${photo.id}`}
                    onClick={() => downloadPhoto(photo)}
                    type="button"
                  ><Download size={16} /></button>
                </div>
              </article>
            ))}
          </div>
        )}
        {selectedIds.size > 0 && (
          <div className="album-selection-bar">
            <p><strong>{selectedIds.size}</strong> photo{selectedIds.size === 1 ? "" : "s"} selected for your album</p>
            <button className="button" disabled={busy === "submit"} onClick={submitAlbumSelections} type="button">
              {busy === "submit" ? "SENDING..." : "SUBMIT SELECTIONS"}
            </button>
          </div>
        )}
      </section>
      {currentPhoto && (
        <div
          className="gallery-lightbox"
          onClick={() => setLightboxIndex(-1)}
          onTouchStart={(event) => { touchStartX.current = event.changedTouches[0].screenX; }}
          onTouchEnd={(event) => {
            if (touchStartX.current === null) return;
            const delta = event.changedTouches[0].screenX - touchStartX.current;
            if (Math.abs(delta) > 50) {
              setLightboxIndex((index) => (index + (delta < 0 ? 1 : -1) + photos.length) % photos.length);
            }
            touchStartX.current = null;
          }}
          role="dialog"
          aria-label="Photo viewer"
          aria-modal="true"
        >
          <button className="gallery-lightbox-close" onClick={() => setLightboxIndex(-1)} type="button" aria-label="Close photo viewer"><X size={23} /></button>
          <button className="gallery-lightbox-arrow is-previous" onClick={(event) => { event.stopPropagation(); setLightboxIndex((index) => (index - 1 + photos.length) % photos.length); }} type="button" aria-label="Previous photo"><ArrowLeft size={24} /></button>
          <figure className="gallery-lightbox-figure" onClick={(event) => event.stopPropagation()}>
            <img src={currentPhoto.signedUrl} alt={currentPhoto.original_name} />
            <figcaption>{currentPhoto.original_name} <span>{lightboxIndex + 1} / {photos.length}</span></figcaption>
            <div className="gallery-lightbox-actions">
              <button className={`gallery-lightbox-action${favoriteIds.has(currentPhoto.id) ? " is-active" : ""}`} onClick={() => toggleFavorite(currentPhoto)} type="button"><Heart fill={favoriteIds.has(currentPhoto.id) ? "currentColor" : "none"} size={17} /> {favoriteIds.has(currentPhoto.id) ? "FAVOURITED" : "FAVOURITE"}</button>
              <button className="gallery-lightbox-action" onClick={() => toggleAlbumSelection(currentPhoto)} type="button"><Check size={16} /> {selectedIds.has(currentPhoto.id) ? "REMOVE FROM ALBUM" : "SELECT FOR ALBUM"}</button>
              <button className="gallery-lightbox-action" onClick={() => downloadPhoto(currentPhoto)} type="button"><Download size={16} /> DOWNLOAD</button>
            </div>
          </figure>
          <button className="gallery-lightbox-arrow is-next" onClick={(event) => { event.stopPropagation(); setLightboxIndex((index) => (index + 1) % photos.length); }} type="button" aria-label="Next photo"><ArrowRight size={24} /></button>
        </div>
      )}
    </main>
  );
}

export function GalleryAdminPage() {
  const [session, setSession] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [loginError, setLoginError] = useState("");
  const [adminError, setAdminError] = useState("");
  const [adminStatus, setAdminStatus] = useState("");
  const [galleries, setGalleries] = useState([]);
  const [selectedGalleryId, setSelectedGalleryId] = useState("");
  const [photos, setPhotos] = useState([]);
  const [favoriteIds, setFavoriteIds] = useState(() => new Set());
  const [galleryCode, setGalleryCode] = useState("");
  const [expiryDraft, setExpiryDraft] = useState("");
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    if (!supabaseConfigured || !supabase) {
      setCheckingSession(false);
      return undefined;
    }
    let active = true;
    supabase.auth.getSession()
      .then(({ data, error }) => {
        if (error) throw error;
        if (active) setSession(data.session);
      })
      .catch((error) => { if (active) setLoginError(error.message); })
      .finally(() => { if (active) setCheckingSession(false); });
    const { data: authListener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        setLoginError("");
        setAdminError("");
      }
    });
    return () => {
      active = false;
      authListener.subscription.unsubscribe();
    };
  }, []);

  const isAdmin = session?.user?.app_metadata?.role === "admin";
  const selectedGallery = galleries.find((item) => item.id === selectedGalleryId);

  useEffect(() => {
    setExpiryDraft(selectedGallery?.expires_at || "");
  }, [selectedGallery?.id, selectedGallery?.expires_at]);

  useEffect(() => {
    if (!isAdmin || !supabase) return undefined;
    let active = true;
    const loadGalleries = async () => {
      setLoading(true);
      setAdminError("");
      const { data, error } = await supabase
        .from("galleries")
        .select("id, client_name, event_title, event_date, expires_at, created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      if (active) {
        setGalleries(data || []);
        setSelectedGalleryId((current) => current && data?.some((item) => item.id === current)
          ? current
          : data?.[0]?.id || "");
      }
    };
    loadGalleries()
      .catch((error) => { if (active) setAdminError(error.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [isAdmin, refreshKey]);

  useEffect(() => {
    if (!isAdmin || !supabase || !selectedGalleryId) {
      setPhotos([]);
      setFavoriteIds(new Set());
      return undefined;
    }
    let active = true;
    const loadPhotos = async () => {
      const [photosResult, favoritesResult] = await Promise.all([
        supabase.from("gallery_photos")
          .select("id, gallery_id, storage_path, original_name, created_at")
          .eq("gallery_id", selectedGalleryId)
          .order("created_at", { ascending: false }),
        supabase.from("gallery_favorites").select("photo_id").eq("gallery_id", selectedGalleryId),
      ]);
      if (photosResult.error) throw photosResult.error;
      if (favoritesResult.error) throw favoritesResult.error;
      const signedPhotos = await createSignedPhotoList(photosResult.data || []);
      if (active) {
        setPhotos(signedPhotos);
        setFavoriteIds(new Set((favoritesResult.data || []).map((item) => item.photo_id)));
      }
    };
    loadPhotos().catch((error) => { if (active) setAdminError(error.message); });
    return () => { active = false; };
  }, [isAdmin, selectedGalleryId, refreshKey]);

  const signInAdmin = async (event) => {
    event.preventDefault();
    if (!supabase) return;
    setLoginError("");
    setSaving("login");
    try {
      const values = new FormData(event.currentTarget);
      const { data, error } = await supabase.auth.signInWithPassword({
        email: String(values.get("email") || ""),
        password: String(values.get("password") || ""),
      });
      if (error) {
        setLoginError("Email or password is incorrect.");
      } else if (data.user?.app_metadata?.role !== "admin") {
        await supabase.auth.signOut();
        setLoginError("This account is not authorized as a studio owner.");
      }
    } catch (error) {
      setLoginError(error instanceof Error ? error.message : "Could not sign in to gallery administration.");
    } finally {
      setSaving("");
    }
  };

  const createGallery = async (event) => {
    event.preventDefault();
    if (!supabase) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    setAdminError("");
    setAdminStatus("");
    setGalleryCode("");
    setSaving("create");
    try {
      const { data, error } = await supabase.functions.invoke("create-gallery", {
        body: {
          clientName: String(values.get("clientName") || ""),
          eventTitle: String(values.get("eventTitle") || ""),
          eventDate: String(values.get("eventDate") || ""),
          expiresAt: String(values.get("expiresAt") || ""),
          phone: String(values.get("phone") || ""),
          password: String(values.get("password") || ""),
        },
      });
      if (error) {
        if (error.context?.status === 403) throw new Error("Studio owner access is required to create galleries.");
        if (error.context?.status === 503) throw new Error("Gallery administration is not configured yet.");
        throw new Error("Could not reach the gallery service. Please try again shortly.");
      }
      if (!data?.galleryCode) throw new Error(data?.error || "Could not create the gallery. Check the details and try again.");
      setGalleryCode(data.galleryCode);
      setAdminStatus("Gallery created. Share the access code and password with the client securely.");
      form.reset();
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : "Could not create the gallery.");
    } finally {
      setSaving("");
    }
  };

  const updateExpiry = async (event) => {
    event.preventDefault();
    if (!supabase || !selectedGalleryId) return;
    setSaving("expiry");
    setAdminError("");
    setAdminStatus("");
    try {
      const { error } = await supabase
        .from("galleries")
        .update({ expires_at: expiryDraft || null })
        .eq("id", selectedGalleryId);
      if (error) throw error;
      setAdminStatus("Gallery expiry updated.");
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : "Could not update the expiry date.");
    } finally {
      setSaving("");
    }
  };

  const uploadPhotos = async (event) => {
    const input = event.currentTarget;
    const files = Array.from(input.files || []);
    const selectedGallery = galleries.find((item) => item.id === selectedGalleryId);
    if (!supabase || !selectedGallery || files.length === 0) return;
    setSaving("upload");
    setAdminError("");
    setAdminStatus("");
    let uploaded = 0;
    const failed = [];
    for (const file of files) {
      let storagePath = "";
      try {
        if (!["image/jpeg", "image/png", "image/webp", "image/avif"].includes(file.type)) {
          throw new Error("Unsupported image type.");
        }
        if (file.size > 50 * 1024 * 1024) throw new Error("Image exceeds the 50 MB limit.");
        const safeName = file.name.replace(/[^\w.-]+/g, "_").slice(-100) || "photo";
        storagePath = `${selectedGallery.id}/${crypto.randomUUID()}-${safeName}`;
        const { error: uploadError } = await supabase.storage.from(bucketName).upload(storagePath, file, {
          contentType: file.type,
          upsert: false,
        });
        if (uploadError) throw uploadError;
        const { error: rowError } = await supabase.from("gallery_photos").insert({
          gallery_id: selectedGallery.id,
          storage_path: storagePath,
          original_name: file.name,
          created_by: session.user.id,
        });
        if (rowError) {
          const { error: cleanupError } = await supabase.storage.from(bucketName).remove([storagePath]);
          if (cleanupError) throw new Error(`${rowError.message} Storage cleanup also failed: ${cleanupError.message}`);
          throw rowError;
        }
        uploaded += 1;
      } catch (error) {
        failed.push(`${file.name}: ${error instanceof Error ? error.message : "upload failed"}`);
      }
    }
    if (failed.length) setAdminError(`Uploaded ${uploaded} of ${files.length}. ${failed.join(" ")}`);
    else setAdminStatus(`${uploaded} photo${uploaded === 1 ? "" : "s"} uploaded.`);
    setSaving("");
    setRefreshKey((key) => key + 1);
    input.value = "";
  };

  const deletePhoto = async (photo) => {
    if (!supabase) return;
    setSaving(`delete-${photo.id}`);
    setAdminError("");
    setAdminStatus("");
    try {
      const { error: removeError } = await supabase.storage.from(bucketName).remove([photo.storage_path]);
      if (removeError) throw removeError;
      const { error: rowError } = await supabase.from("gallery_photos").delete().eq("id", photo.id);
      if (rowError) throw new Error(`Photo file removed, but its gallery record could not be deleted: ${rowError.message}`);
      setAdminStatus(`${photo.original_name} deleted.`);
      setRefreshKey((key) => key + 1);
    } catch (error) {
      setAdminError(error instanceof Error ? `Could not delete ${photo.original_name}: ${error.message}` : `Could not delete ${photo.original_name}.`);
    } finally {
      setSaving("");
    }
  };

  const copyGalleryCode = async () => {
    try {
      await navigator.clipboard.writeText(galleryCode);
      setAdminStatus("Gallery code copied.");
    } catch {
      setAdminError("Could not copy the code. Select and copy it manually.");
    }
  };

  const signOutAdmin = async () => {
    if (!supabase) return;
    setSaving("logout");
    try {
      const { error } = await supabase.auth.signOut();
      if (error) throw error;
      window.location.hash = "#home";
    } catch (error) {
      setAdminError(error instanceof Error ? error.message : "Could not log out.");
    } finally {
      setSaving("");
    }
  };

  if (checkingSession) {
    return <main className="gallery-state-page"><LoaderCircle className="gallery-spinner" /><p>Checking studio access...</p></main>;
  }

  if (!supabaseConfigured || !supabase) {
    return (
      <main className="gallery-state-page">
        <section className="gallery-state-card">
          <div className="gallery-ornament" aria-hidden="true"><span />✦<span /></div>
          <h1>Gallery service not connected</h1>
          <p>Supabase is not configured for this website yet.</p>
          <a className="button" href="#home">BACK TO WEBSITE</a>
        </section>
      </main>
    );
  }

  if (!session || !isAdmin) {
    return (
      <main className="gallery-auth-page">
        <a className="gallery-back-link" href="#home"><ArrowLeft size={16} /> Back to Ela Capture</a>
        <section className="gallery-auth-card gallery-admin-login-card">
          <a className="gallery-auth-logo" href="#home" aria-label="Ela Capture home"><img src="/ela-capture-logo.png" alt="Ela Capture" /></a>
          <div className="gallery-ornament" aria-hidden="true"><span />✦<span /></div>
          <span className="eyebrow">STUDIO OWNER · PRIVATE ACCESS</span>
          <h1>Gallery administration</h1>
          <p className="gallery-auth-subtitle">Sign in with the studio owner account.</p>
          <form className="gallery-form" onSubmit={signInAdmin}>
            <label>EMAIL ADDRESS<input autoComplete="username" name="email" required type="email" /></label>
            <label>PASSWORD<input autoComplete="current-password" name="password" required type="password" /></label>
            {loginError && <p className="gallery-form-message is-error" role="alert">{loginError}</p>}
            <button className="button gallery-submit" disabled={saving === "login"} type="submit">
              {saving === "login" ? "SIGNING IN..." : "OWNER SIGN IN"}
            </button>
          </form>
          <a className="gallery-owner-link" href="#gallery-login">Back to client login</a>
        </section>
      </main>
    );
  }

  return (
    <main className="gallery-admin-page">
      <div className="gallery-admin-shell">
        <header className="gallery-admin-header">
          <div><span className="eyebrow">ELA CAPTURE · PRIVATE ADMIN</span><h1>Client galleries</h1><p>Create private collections and manage their photos.</p></div>
          <button className="gallery-logout" disabled={saving === "logout"} onClick={signOutAdmin} type="button"><LogOut size={15} /> LOG OUT</button>
        </header>
        {(adminError || adminStatus) && <p className={`gallery-admin-message${adminError ? " is-error" : ""}`} role={adminError ? "alert" : "status"}>{adminError || adminStatus}</p>}
        {galleryCode && (
          <section className="created-gallery-code">
            <div><span>NEW GALLERY ACCESS CODE</span><strong>{galleryCode}</strong><p>Share this code and the client password privately. The code will not be shown again.</p></div>
            <button className="button" onClick={copyGalleryCode} type="button">COPY CODE</button>
          </section>
        )}
        <section className="gallery-admin-panel">
          <div className="gallery-admin-section-heading"><span className="eyebrow">NEW COLLECTION</span><h2>Create a client gallery</h2></div>
          <form className="gallery-admin-form" onSubmit={createGallery}>
            <label>CLIENT NAME<input maxLength="120" name="clientName" required /></label>
            <label>EVENT TITLE<input maxLength="120" name="eventTitle" placeholder="Wedding, reception, birthday..." required /></label>
            <label>EVENT DATE<input name="eventDate" required type="date" /></label>
            <label>EXPIRY DATE<input name="expiresAt" type="date" /></label>
            <label>CLIENT PHONE (OPTIONAL)<input name="phone" pattern={"\\+[1-9][0-9]{7,14}"} placeholder="+918778250699" type="tel" /></label>
            <label>INITIAL PASSWORD<input minLength="10" maxLength="128" name="password" required type="password" /></label>
            <p className="gallery-admin-form-note">Passwords are stored by Supabase Auth as secure hashes and are not saved in gallery records. Use at least 10 characters.</p>
            <button className="button" disabled={saving === "create"} type="submit">{saving === "create" ? "CREATING..." : "CREATE GALLERY"}</button>
          </form>
        </section>
        <section className="gallery-admin-panel">
          <div className="gallery-admin-section-heading"><span className="eyebrow">PRIVATE COLLECTIONS</span><h2>Manage galleries</h2></div>
          {loading && <p>Loading galleries...</p>}
          {!loading && galleries.length === 0 && <p className="gallery-admin-empty">No galleries yet. Create one above to get started.</p>}
          {galleries.length > 0 && (
            <div className="gallery-admin-manager">
              <label className="gallery-admin-picker">SELECT GALLERY
                <select value={selectedGalleryId} onChange={(event) => {
                  setSelectedGalleryId(event.target.value);
                  setExpiryDraft(galleries.find((item) => item.id === event.target.value)?.expires_at || "");
                }}>
                  {galleries.map((item) => <option key={item.id} value={item.id}>{item.client_name} — {item.event_title}</option>)}
                </select>
              </label>
              {selectedGallery && (
                <>
                  <div className="gallery-admin-gallery-heading">
                    <div><h3>{selectedGallery.client_name}</h3><p>{selectedGallery.event_title} · {displayDate(selectedGallery.event_date)}</p></div>
                    <form className="gallery-expiry-form" onSubmit={updateExpiry}>
                      <label>EXPIRES ON<input onChange={(event) => setExpiryDraft(event.target.value)} type="date" value={expiryDraft} /></label>
                      <button disabled={saving === "expiry"} type="submit">{saving === "expiry" ? "SAVING..." : "SAVE EXPIRY"}</button>
                    </form>
                  </div>
                  <label className="gallery-upload-button">
                    <ImagePlus size={17} /> {saving === "upload" ? "UPLOADING PHOTOS..." : "UPLOAD PHOTOS IN BULK"}
                    <input accept="image/jpeg,image/png,image/webp,image/avif" disabled={saving === "upload"} multiple onChange={uploadPhotos} type="file" />
                  </label>
                  {photos.length === 0 ? <p className="gallery-admin-empty">No photos have been uploaded for this gallery.</p> : (
                    <div className="gallery-admin-photo-grid">
                      {photos.map((photo) => (
                        <article className="gallery-admin-photo" key={photo.id}>
                          <img alt={photo.original_name} loading="lazy" src={photo.signedUrl} />
                          <div>
                            <span>{favoriteIds.has(photo.id) ? <><Heart fill="currentColor" size={14} /> Client favourite</> : "Not favourited"}</span>
                            <button aria-label={`Delete ${photo.original_name}`} disabled={saving === `delete-${photo.id}`} onClick={() => deletePhoto(photo)} type="button"><Trash2 size={15} /> DELETE</button>
                          </div>
                        </article>
                      ))}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </section>
        <a className="gallery-owner-link" href="#home">← Back to website</a>
      </div>
    </main>
  );
}
