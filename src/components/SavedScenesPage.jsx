import { useState, useEffect, useRef, useCallback, useMemo } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Trash, CircleNotch, Warning, ImageBroken, Sparkle, FigmaLogo } from '@phosphor-icons/react'
import { SlidersHorizontal } from 'lucide-react'
import { getScenes, getProjects, deleteScene, checkCmsHealth, titleToSlug, verifyDeletePassword } from '@/lib/scenesApi'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog'
import { sceneMatchesColorFamily } from '@/lib/sceneFilters'
import SceneFilterBar from '@/components/SceneFilterBar'
import '../App.css'

function SceneCard({ scene, onNavigate, onDelete }) {
  const [isHovered, setIsHovered] = useState(false)
  const [imageError, setImageError] = useState(false)

  const isPendingReview = scene.scene_data?.pendingReview === true
  // `source` column, with the older in-scene_data tag as a fallback.
  const isFromFigma = (scene.source || scene.scene_data?.createdWith) === 'figma-plugin'

  // Supabase returns full URLs, no need to prepend base
  const thumbnailUrl = scene.thumbnail?.small || null

  // Use long description for alt text, fallback to short description or title
  const altText = scene.long_description || scene.short_description || scene.title

  return (
    <div
      className="group relative rounded-xl overflow-hidden bg-card border border-border transition-all hover:border-primary/50 hover:shadow-lg cursor-pointer"
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onClick={() => onNavigate(scene)}
    >
      {/* Thumbnail */}
      <div className="aspect-video bg-muted relative">
        {thumbnailUrl && !imageError ? (
          <img
            src={thumbnailUrl}
            alt={altText}
            title={altText}
            className="w-full h-full object-cover"
            onError={() => setImageError(true)}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center text-muted-foreground">
            <ImageBroken size={48} weight="light" />
          </div>
        )}

        {/* AI-generated static icon */}
        {isPendingReview && (
          <div className="absolute bottom-2 left-2 p-1.5 rounded-lg bg-black/50">
            <Sparkle size={16} weight="fill" className="text-amber-400" />
          </div>
        )}

        {/* Hover overlay */}
        <div
          className={cn(
            "absolute inset-0 bg-transparent md:bg-black/60 flex items-center justify-center transition-opacity",
            isHovered ? "md:opacity-100" : "md:opacity-0"
          )}
        >
          <span className="text-white font-medium hidden md:block">View Scene</span>
        </div>
      </div>

      {/* Info */}
      <div className="p-3">
        <div className="flex items-center gap-2">
          <h3 className="font-medium text-base truncate">{scene.title}</h3>
          {isPendingReview && (
            <span className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-amber-500/15 text-amber-500 border border-amber-500/25">
              Pending Review
            </span>
          )}
          {isFromFigma && (
            <span
              className="shrink-0 inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wide bg-violet-500/15 text-violet-400 border border-violet-500/25"
              title="Made in the Figma plugin"
            >
              <FigmaLogo size={11} weight="bold" />
              Figma
            </span>
          )}
        </div>
        {scene.short_description && (
          <p className="text-sm text-muted-foreground mt-1 line-clamp-2">
            {scene.short_description}
          </p>
        )}
      </div>

      {/* Delete button - always visible on mobile, hover-only on desktop */}
      <button
        className={cn(
          "absolute top-2 right-2 p-1.5 rounded-lg bg-black/50 text-white hover:bg-destructive transition-all",
          isHovered ? "md:opacity-100" : "md:opacity-0"
        )}
        onClick={(e) => {
          e.stopPropagation()
          onDelete(scene)
        }}
      >
        <Trash size={16} weight="bold" />
      </button>
    </div>
  )
}

function SavedScenesPage() {
  const navigate = useNavigate()

  const PAGE_SIZE = 20

  const [scenes, setScenes] = useState([])
  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingMore, setIsLoadingMore] = useState(false)
  const [error, setError] = useState(null)
  const [cmsAvailable, setCmsAvailable] = useState(false)
  const [totalDocs, setTotalDocs] = useState(0)
  const [deleteDialog, setDeleteDialog] = useState({ open: false, scene: null })
  const [isDeleting, setIsDeleting] = useState(false)
  const [deletePassword, setDeletePassword] = useState('')
  const [passwordError, setPasswordError] = useState('')

  // Filter state. `projectId` is URL-backed (?project=<id>) so a filtered view
  // is bookmarkable and always reflects the live DB; the other filters stay local.
  const [searchParams, setSearchParams] = useSearchParams()
  const projectId = searchParams.get('project') || null
  const setProjectId = useCallback((id) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (id) next.set('project', id)
      else next.delete('project')
      return next
    }, { replace: true })
  }, [setSearchParams])

  const [status, setStatus] = useState('published')
  const [backgroundType, setBackgroundType] = useState(null)
  const [colorFamily, setColorFamily] = useState(null)
  const [projects, setProjects] = useState([])
  // Open the filter panel by default on a deep-linked project so the active
  // filter is visible rather than silently applied.
  const [showFilters, setShowFilters] = useState(() => !!searchParams.get('project'))

  const sentinelRef = useRef(null)
  const serverFilteredTotal = useRef(0)

  const hasActiveFilters = backgroundType || projectId || colorFamily

  // Apply color filter client-side
  const filteredScenes = useMemo(() => {
    if (!colorFamily) return scenes
    return scenes.filter((scene) => sceneMatchesColorFamily(scene, colorFamily))
  }, [scenes, colorFamily])

  const hasMore = colorFamily
    ? scenes.length < serverFilteredTotal.current
    : scenes.length < totalDocs

  // Check CMS and fetch scenes on mount
  useEffect(() => {
    const init = async () => {
      const isHealthy = await checkCmsHealth()
      setCmsAvailable(isHealthy)

      if (isHealthy) {
        fetchScenes()
        getProjects().then(setProjects).catch(() => {})
      } else {
        setIsLoading(false)
        setError('Unable to connect to database. Check your internet connection.')
      }
    }
    init()
  }, [])

  // Re-fetch when server-side filters change
  useEffect(() => {
    if (!cmsAvailable) return
    fetchScenes()
  }, [backgroundType, projectId, status])

  const fetchScenes = async () => {
    try {
      setIsLoading(true)
      setError(null)
      const response = await getScenes({
        offset: 0,
        limit: PAGE_SIZE,
        backgroundType,
        projectId,
        status,
      })
      setScenes(response.docs || [])
      setTotalDocs(response.totalDocs || 0)
      serverFilteredTotal.current = response.totalDocs || 0
    } catch (err) {
      console.error('Failed to fetch scenes:', err)
      setError('Failed to load scenes. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const loadMore = useCallback(async () => {
    if (isLoadingMore || !hasMore) return
    try {
      setIsLoadingMore(true)
      const response = await getScenes({
        offset: scenes.length,
        limit: PAGE_SIZE,
        backgroundType,
        projectId,
        status,
      })
      setScenes((prev) => [...prev, ...(response.docs || [])])
      setTotalDocs(response.totalDocs || 0)
      serverFilteredTotal.current = response.totalDocs || 0
    } catch (err) {
      console.error('Failed to load more scenes:', err)
    } finally {
      setIsLoadingMore(false)
    }
  }, [isLoadingMore, hasMore, scenes.length, backgroundType, projectId, status])

  // Infinite scroll via IntersectionObserver
  useEffect(() => {
    const el = sentinelRef.current
    if (!el) return
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMore()
      },
      { rootMargin: '200px' }
    )
    observer.observe(el)
    return () => observer.disconnect()
  }, [loadMore])

  const handleNavigateToScene = (scene) => {
    const slug = titleToSlug(scene.title)
    navigate(`/scenes/${slug}`)
  }

  const handleClearFilters = () => {
    setBackgroundType(null)
    setProjectId(null)
    setColorFamily(null)
  }

  const handleDeleteScene = async () => {
    if (!deleteDialog.scene) return

    if (!deletePassword.trim()) {
      setPasswordError('Please enter the password')
      return
    }

    try {
      setIsDeleting(true)
      setPasswordError('')

      const isValid = await verifyDeletePassword(deletePassword)
      if (!isValid) {
        setPasswordError('Incorrect password')
        setIsDeleting(false)
        return
      }

      await deleteScene(deleteDialog.scene.id)
      setScenes((prev) => prev.filter((s) => s.id !== deleteDialog.scene.id))
      setDeleteDialog({ open: false, scene: null })
      setDeletePassword('')
    } catch (err) {
      console.error('Failed to delete scene:', err)
      setError('Failed to delete scene. Please try again.')
    } finally {
      setIsDeleting(false)
    }
  }

  const displayedCount = filteredScenes.length
  const displayedTotal = colorFamily ? filteredScenes.length : totalDocs

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="sticky top-0 z-50 border-b border-border bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/60">
        <div className="container max-w-420 mx-auto px-4 h-14 flex items-center gap-4">
          <Button
            variant="ghost"
            size="icon"
            onClick={() => navigate('/')}
          >
            <ArrowLeft size={20} weight="bold" />
          </Button>
          <div className="flex flex-row flex-wrap justify-start items-baseline gap-4">
            <h1 className="text-lg font-semibold">Saved Scenes</h1>
            <span className="text-sm text-muted-foreground">
              {displayedCount} of {displayedTotal} {displayedTotal === 1 ? 'scene' : 'scenes'}
            </span>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <div role="group" aria-label="Scene status" className="inline-flex rounded-md border border-border p-0.5 text-xs font-semibold">
              {[
                { key: 'published', label: 'Published', active: 'bg-emerald-500/15 text-emerald-500' },
                { key: 'pending', label: 'Pending review', active: 'bg-amber-500/15 text-amber-500' },
              ].map(({ key, label, active }) => (
                <button
                  key={key}
                  type="button"
                  aria-pressed={status === key}
                  onClick={() => setStatus(key)}
                  className={cn(
                    'px-2.5 py-1 rounded transition-colors',
                    status === key ? active : 'text-muted-foreground hover:text-foreground'
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <Button
              variant={hasActiveFilters ? "default" : "ghost"}
              size="icon"
              onClick={() => setShowFilters((v) => !v)}
              className="relative"
            >
              <SlidersHorizontal size={20} />
              {hasActiveFilters && (
                <span className="absolute -top-1 -right-1 w-2 h-2 rounded-full bg-primary" />
              )}
            </Button>
          </div>
        </div>
      </header>

      {/* Filter bar */}
      {showFilters && (
        <SceneFilterBar
          projects={projects}
          projectId={projectId}
          onProjectChange={setProjectId}
          backgroundType={backgroundType}
          onBackgroundTypeChange={setBackgroundType}
          colorFamily={colorFamily}
          onColorFamilyChange={setColorFamily}
          onClear={handleClearFilters}
          hasActiveFilters={hasActiveFilters}
        />
      )}

      {/* Content */}
      <main className="container w-full max-w-420 mx-auto px-4 py-6">
        {isLoading ? (
          <div className="flex items-center justify-center py-20">
            <CircleNotch size={32} className="animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <Warning size={48} className="text-destructive mb-4" weight="light" />
            <p className="text-muted-foreground max-w-md">{error}</p>
            {cmsAvailable && (
              <Button
                variant="outline"
                className="mt-4"
                onClick={fetchScenes}
              >
                Try Again
              </Button>
            )}
          </div>
        ) : filteredScenes.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-20 text-center">
            <p className="text-muted-foreground mb-4">
              {hasActiveFilters
                ? 'No scenes match the current filters'
                : 'No saved scenes yet'}
            </p>
            {hasActiveFilters ? (
              <Button variant="outline" onClick={handleClearFilters}>
                Clear Filters
              </Button>
            ) : (
              <Button
                variant="outline"
                onClick={() => navigate('/')}
              >
                Create your first scene
              </Button>
            )}
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
              {filteredScenes.map((scene) => (
                <SceneCard
                  key={scene.id}
                  scene={scene}
                  onNavigate={handleNavigateToScene}
                  onDelete={(s) => setDeleteDialog({ open: true, scene: s })}
                />
              ))}
            </div>

            {/* Infinite scroll sentinel */}
            <div ref={sentinelRef} className="h-1" />
            {isLoadingMore && (
              <div className="flex items-center justify-center py-8">
                <CircleNotch size={24} className="animate-spin text-muted-foreground" />
              </div>
            )}
          </>
        )}
      </main>

      {/* Delete confirmation dialog */}
      <Dialog
        open={deleteDialog.open}
        onOpenChange={(open) => {
          if (!isDeleting) {
            setDeleteDialog({ open, scene: open ? deleteDialog.scene : null })
            if (!open) {
              setDeletePassword('')
              setPasswordError('')
            }
          }
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete Scene</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete "{deleteDialog.scene?.title}"? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 py-4">
            <Label htmlFor="delete-password">Enter password to confirm</Label>
            <Input
              id="delete-password"
              type="password"
              placeholder="Password"
              value={deletePassword}
              onChange={(e) => {
                setDeletePassword(e.target.value)
                setPasswordError('')
              }}
              disabled={isDeleting}
            />
            {passwordError && (
              <p className="text-sm text-destructive">{passwordError}</p>
            )}
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setDeleteDialog({ open: false, scene: null })
                setDeletePassword('')
                setPasswordError('')
              }}
              disabled={isDeleting}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDeleteScene}
              disabled={isDeleting}
              className="ml-2"
            >
              {isDeleting ? (
                <>
                  <CircleNotch size={16} className="animate-spin" />
                  Deleting...
                </>
              ) : (
                'Delete'
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}

export default SavedScenesPage
