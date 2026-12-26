import { Image } from 'expo-image';
import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
} from 'react-native';

import { isValidCoordinates, type Coordinates } from '@/core/domain/geo-rules';
import {
  clampZoom,
  computeFitViewport,
  computeVisibleTiles,
  latLngToViewportPx,
  latLngToWorldPx,
  projectPolylineSegments,
  TILE_SIZE,
  worldPxToLatLng,
  type MapStyleMode,
} from '@/core/domain/navigation-rules';
import type { Branch } from '@/core/domain/types';
import { mapTileSource } from '@/shared/platform/map-client';
import { Radius, Spacing } from '@/shared/theme/theme';
import { useTheme } from '@/shared/theme/use-theme';
import { Icon } from '@/shared/ui/icon';
import { ThemedText } from '@/shared/ui/themed-text';

export interface InAppRouteMapProps {
  /** Destination clinic branches to pin on the map. */
  branches: readonly Branch[];
  selectedBranchId?: string | null;
  onSelectBranch?: (branchId: string) => void;
  /** Live patient GPS position (or manual origin). */
  userCoords: Coordinates | null;
  /** Optional GPS accuracy in meters (renders accuracy indicator). */
  userAccuracyMeters?: number | null;
  /** Real road polyline coordinates from OSRM routing engine. */
  routeGeometry?: readonly Coordinates[];
  /** Optional next maneuver waypoint highlight during turn-by-turn navigation. */
  nextManeuverCoords?: Coordinates | null;
  /** Whether the camera follows the user's live GPS updates automatically. */
  followUser?: boolean;
  onFollowUserChange?: (following: boolean) => void;
  /** Admin pin-picker mode: draggable & tap-to-place clinic coordinate marker. */
  editablePin?: Coordinates | null;
  onEditablePinChange?: (coords: Coordinates) => void;
  /** Patient tap-to-pick-origin mode when GPS is unavailable or weak. */
  pickOriginMode?: boolean;
  onPickOrigin?: (coords: Coordinates) => void;
  /** Change token (e.g. search selection or branch version) that re-centers the viewport. */
  focusKey?: string;
  /** Whether the device has Internet connectivity for loading map tiles. */
  isOnline?: boolean;
  height?: number;
}

/** Neutral Vietnam overview center used ONLY when zero valid branch/pin/user coordinates exist. */
const EMPTY_FALLBACK_CENTER: Coordinates = { latitude: 16.0471, longitude: 108.2068 };

function roundCoord(v: number): number {
  return Math.round(v * 1_000_000) / 1_000_000;
}

/**
 * Interactive Cross-Platform In-App Slippy Tile Map (iOS, Android & Web).
 * Renders real OpenStreetMap / Carto tiles with pan, zoom, route polyline,
 * live user marker, clinic markers, Admin tap/drag-and-drop pin placement,
 * fit-route, recenter, and map style switcher.
 */
export function InAppRouteMap({
  branches,
  selectedBranchId,
  onSelectBranch,
  userCoords,
  userAccuracyMeters,
  routeGeometry = [],
  nextManeuverCoords = null,
  followUser = false,
  onFollowUserChange,
  editablePin = null,
  onEditablePinChange,
  pickOriginMode = false,
  onPickOrigin,
  focusKey,
  isOnline = true,
  height = 340,
}: InAppRouteMapProps) {
  const theme = useTheme();
  const [size, setSize] = useState({ width: 360, height });
  const [manualViewport, setManualViewport] = useState<{
    forSig: string;
    center: Coordinates;
    zoom: number;
  } | null>(null);
  const [mapStyle, setMapStyle] = useState<MapStyleMode>('osm');
  const [draggingPin, setDraggingPin] = useState(false);
  const [tileStats, setTileStats] = useState<{ style: MapStyleMode; loaded: number; failed: number; fallbackUsed: boolean }>({
    style: 'osm',
    loaded: 0,
    failed: 0,
    fallbackUsed: false,
  });
  const [tileRetryNonce, setTileRetryNonce] = useState(0);

  const touchOriginRef = useRef<{ x: number; y: number; localX: number; localY: number; moved: boolean } | null>(null);
  const dragStartRef = useRef<{ touchX: number; touchY: number; worldX: number; worldY: number; zoom: number } | null>(
    null,
  );
  const pinDragStartRef = useRef<{ touchX: number; touchY: number; pinWorldX: number; pinWorldY: number; zoom: number } | null>(
    null,
  );

  const validBranches = useMemo(
    () => branches.filter((b) => isValidCoordinates(b.latitude, b.longitude)),
    [branches],
  );

  // Re-center automatically when focusKey or selected branch's coordinates/version change (pure derived state)
  const viewportSig = useMemo(() => {
    const sel = validBranches.find((b) => b.id === selectedBranchId);
    const branchPart = sel
      ? `${sel.id}:${sel.location_version}:${sel.latitude}:${sel.longitude}`
      : validBranches.map((b) => `${b.id}:${b.location_version}`).join('|');
    return `${focusKey ?? ''}#${branchPart}`;
  }, [validBranches, selectedBranchId, focusKey]);

  const activeManualViewport = manualViewport?.forSig === viewportSig ? manualViewport : null;

  // Purely derived default viewport (fit route if available, else editablePin, else branches + user)
  const autoViewport = useMemo(() => {
    const pts: Coordinates[] = [];
    if (routeGeometry.length >= 2) {
      pts.push(...routeGeometry);
    } else if (editablePin && isValidCoordinates(editablePin.latitude, editablePin.longitude)) {
      pts.push(editablePin);
    } else {
      for (const b of validBranches) {
        pts.push({ latitude: b.latitude!, longitude: b.longitude! });
      }
      if (userCoords && isValidCoordinates(userCoords.latitude, userCoords.longitude)) {
        pts.push(userCoords);
      }
    }
    if (pts.length === 0) return { center: EMPTY_FALLBACK_CENTER, zoom: 6 };
    return computeFitViewport(pts, size.width, size.height, 44);
  }, [routeGeometry, editablePin, validBranches, userCoords, size.width, size.height]);

  // Effective viewport: followUser centers on user; manual zoom always takes precedence so zoom-out works
  const effectiveViewport = useMemo(() => {
    if (followUser && userCoords && isValidCoordinates(userCoords.latitude, userCoords.longitude)) {
      return {
        center: userCoords,
        zoom: activeManualViewport?.zoom ?? Math.max(autoViewport.zoom, 16),
      };
    }
    return activeManualViewport ?? autoViewport;
  }, [followUser, userCoords, activeManualViewport, autoViewport]);

  const { center, zoom } = effectiveViewport;

  const fitAllPoints = useCallback(() => {
    setManualViewport(null);
    onFollowUserChange?.(false);
  }, [onFollowUserChange]);

  const handleResponderGrant = (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    const world = latLngToWorldPx(center, zoom);
    dragStartRef.current = { touchX: pageX, touchY: pageY, worldX: world.x, worldY: world.y, zoom };
    onFollowUserChange?.(false);
  };

  const handleResponderMove = (e: GestureResponderEvent) => {
    const start = dragStartRef.current;
    if (!start) return;
    const dx = e.nativeEvent.pageX - start.touchX;
    const dy = e.nativeEvent.pageY - start.touchY;
    if (touchOriginRef.current && (Math.abs(dx) > 6 || Math.abs(dy) > 6)) {
      touchOriginRef.current.moved = true;
    }
    const worldSize = TILE_SIZE * Math.pow(2, start.zoom);
    const wrappedX = (((start.worldX - dx) % worldSize) + worldSize) % worldSize;
    const clampedY = Math.max(0, Math.min(worldSize, start.worldY - dy));
    const nextCenter = worldPxToLatLng(wrappedX, clampedY, start.zoom);
    setManualViewport({ forSig: viewportSig, center: nextCenter, zoom: start.zoom });
  };

  const handleResponderRelease = () => {
    dragStartRef.current = null;
    touchOriginRef.current = null;
  };

  const handleMapTap = (localX: number, localY: number) => {
    const tapTarget = onEditablePinChange ?? (pickOriginMode ? onPickOrigin : undefined);
    if (!tapTarget) return;
    const cWorld = latLngToWorldPx(center, zoom);
    const worldSize = TILE_SIZE * Math.pow(2, zoom);
    const targetWorldX = (((cWorld.x + (localX - size.width / 2)) % worldSize) + worldSize) % worldSize;
    const targetWorldY = Math.max(0, Math.min(worldSize, cWorld.y + (localY - size.height / 2)));
    const next = worldPxToLatLng(targetWorldX, targetWorldY, zoom);
    if (isValidCoordinates(next.latitude, next.longitude)) {
      tapTarget({ latitude: roundCoord(next.latitude), longitude: roundCoord(next.longitude) });
    }
  };

  const handleTileLoad = () => {
    setTileStats((prev) =>
      prev.style === mapStyle
        ? { ...prev, loaded: prev.loaded + 1 }
        : { style: mapStyle, loaded: 1, failed: 0, fallbackUsed: prev.fallbackUsed },
    );
  };

  const handleTileError = () => {
    setTileStats((prev) => {
      const sameStyle = prev.style === mapStyle;
      const nextFailed = sameStyle ? prev.failed + 1 : 1;
      const nextLoaded = sameStyle ? prev.loaded : 0;
      if (mapStyle === 'osm' && !prev.fallbackUsed && nextLoaded === 0 && nextFailed >= 3) {
        // Automatic one-time fallback from OSM to Carto Voyager when OSM tiles fail
        setMapStyle('carto_light');
        return { style: 'carto_light', loaded: 0, failed: 0, fallbackUsed: true };
      }
      return { style: mapStyle, loaded: nextLoaded, failed: nextFailed, fallbackUsed: prev.fallbackUsed };
    });
  };

  const tileServiceFailed = isOnline && tileStats.style === mapStyle && tileStats.loaded === 0 && tileStats.failed >= 4;

  const handlePinDragGrant = (e: GestureResponderEvent) => {
    if (!editablePin || !onEditablePinChange) return;
    const world = latLngToWorldPx(editablePin, zoom);
    pinDragStartRef.current = {
      touchX: e.nativeEvent.pageX,
      touchY: e.nativeEvent.pageY,
      pinWorldX: world.x,
      pinWorldY: world.y,
      zoom,
    };
    setDraggingPin(true);
  };

  const handlePinDragMove = (e: GestureResponderEvent) => {
    const start = pinDragStartRef.current;
    if (!start || !onEditablePinChange) return;
    const dx = e.nativeEvent.pageX - start.touchX;
    const dy = e.nativeEvent.pageY - start.touchY;
    const worldSize = TILE_SIZE * Math.pow(2, start.zoom);
    const nextX = (((start.pinWorldX + dx) % worldSize) + worldSize) % worldSize;
    const nextY = Math.max(0, Math.min(worldSize, start.pinWorldY + dy));
    const next = worldPxToLatLng(nextX, nextY, start.zoom);
    if (isValidCoordinates(next.latitude, next.longitude)) {
      onEditablePinChange({ latitude: roundCoord(next.latitude), longitude: roundCoord(next.longitude) });
    }
  };

  const handlePinDragRelease = () => {
    pinDragStartRef.current = null;
    setDraggingPin(false);
  };

  const handleLayout = (e: LayoutChangeEvent) => {
    const { width, height: h } = e.nativeEvent.layout;
    if (width > 0 && h > 0) {
      setSize({ width, height: h });
    }
  };

  const tiles = useMemo(
    () => (isOnline ? computeVisibleTiles(center, zoom, size.width, size.height, mapStyle) : []),
    [isOnline, center, zoom, size.width, size.height, mapStyle],
  );

  const polylineSegments = useMemo(
    () => projectPolylineSegments(routeGeometry, center, zoom, size.width, size.height),
    [routeGeometry, center, zoom, size.width, size.height],
  );

  const userPx = useMemo(
    () =>
      userCoords && isValidCoordinates(userCoords.latitude, userCoords.longitude)
        ? latLngToViewportPx(userCoords, center, zoom, size.width, size.height)
        : null,
    [userCoords, center, zoom, size.width, size.height],
  );

  const maneuverPx = useMemo(
    () =>
      nextManeuverCoords && isValidCoordinates(nextManeuverCoords.latitude, nextManeuverCoords.longitude)
        ? latLngToViewportPx(nextManeuverCoords, center, zoom, size.width, size.height)
        : null,
    [nextManeuverCoords, center, zoom, size.width, size.height],
  );

  const editablePinPx = useMemo(
    () =>
      editablePin && isValidCoordinates(editablePin.latitude, editablePin.longitude)
        ? latLngToViewportPx(editablePin, center, zoom, size.width, size.height)
        : null,
    [editablePin, center, zoom, size.width, size.height],
  );

  const recenterUser = () => {
    if (!userCoords || !isValidCoordinates(userCoords.latitude, userCoords.longitude)) return;
    setManualViewport({ forSig: viewportSig, center: userCoords, zoom: Math.max(zoom, 16) });
    onFollowUserChange?.(true);
  };

  return (
    <View
      onLayout={handleLayout}
      onTouchStart={(e) => {
        touchOriginRef.current = {
          x: e.nativeEvent.pageX,
          y: e.nativeEvent.pageY,
          localX: e.nativeEvent.locationX,
          localY: e.nativeEvent.locationY,
          moved: false,
        };
      }}
      onTouchEnd={(e) => {
        const origin = touchOriginRef.current;
        if (origin && !origin.moved && (onEditablePinChange || (pickOriginMode && onPickOrigin)) && !draggingPin) {
          const dx = Math.abs(e.nativeEvent.pageX - origin.x);
          const dy = Math.abs(e.nativeEvent.pageY - origin.y);
          if (dx <= 6 && dy <= 6) {
            handleMapTap(origin.localX, origin.localY);
          }
        }
        touchOriginRef.current = null;
      }}
      onTouchCancel={() => {
        touchOriginRef.current = null;
      }}
      onStartShouldSetResponder={() => false}
      onMoveShouldSetResponder={(e) => {
        if (draggingPin) return false;
        const origin = touchOriginRef.current;
        if (!origin) return false;
        const dx = Math.abs(e.nativeEvent.pageX - origin.x);
        const dy = Math.abs(e.nativeEvent.pageY - origin.y);
        return dx > 8 || dy > 8;
      }}
      onResponderTerminationRequest={() => false}
      onResponderGrant={handleResponderGrant}
      onResponderMove={handleResponderMove}
      onResponderRelease={handleResponderRelease}
      onResponderTerminate={handleResponderRelease}
      style={[
        styles.viewport,
        { height, backgroundColor: theme.backgroundElement, borderColor: theme.border },
      ]}>
      {/* Slippy Map Raster Tiles (OpenStreetMap / Carto) */}
      {tiles.map((t) => (
        <Image
          key={`${t.key}-${tileRetryNonce}`}
          source={mapTileSource(t.url)}
          style={[styles.tile, { left: t.left, top: t.top }]}
          contentFit="cover"
          cachePolicy="memory-disk"
          recyclingKey={`${t.key}-${tileRetryNonce}`}
          onLoad={handleTileLoad}
          onError={handleTileError}
        />
      ))}

      {/* Offline tile notice (never fake offline map tiles) */}
      {!isOnline ? (
        <View style={[styles.offlineOverlay, { backgroundColor: theme.surface, borderColor: theme.warning }]}>
          <Icon name="cloud-offline-outline" size={18} color="warning" />
          <ThemedText type="caption" style={styles.flex}>
            Đang ngoại tuyến — không thể tải nền bản đồ trực tuyến khi chưa có dữ liệu bản đồ offline.
          </ThemedText>
        </View>
      ) : tileServiceFailed ? (
        <View style={[styles.offlineOverlay, { backgroundColor: theme.surface, borderColor: theme.danger }]}>
          <Icon name="alert-circle-outline" size={18} color="danger" />
          <ThemedText type="caption" style={styles.flex}>
            Không tải được nền bản đồ trực tuyến. Tuyến đường và vị trí vẫn hiển thị.
          </ThemedText>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Thử tải lại nền bản đồ"
            onPress={() => {
              setTileStats({ style: mapStyle, loaded: 0, failed: 0, fallbackUsed: false });
              setTileRetryNonce((n) => n + 1);
            }}
            style={[styles.retryTileBtn, { borderColor: theme.primary }]}>
            <ThemedText type="caption" themeColor="primary" style={{ fontWeight: '700' }}>
              Thử lại
            </ThemedText>
          </Pressable>
        </View>
      ) : null}

      {/* Route Polyline (real OSRM GeoJSON path) */}
      {polylineSegments.map((seg) => (
        <View
          key={seg.key}
          pointerEvents="none"
          style={[
            styles.routeSegment,
            {
              width: seg.length,
              left: seg.cx - seg.length / 2,
              top: seg.cy - 3,
              backgroundColor: theme.primary,
              transform: [{ rotate: `${seg.angleRad}rad` }],
            },
          ]}
        />
      ))}

      {/* Next maneuver highlight dot */}
      {maneuverPx ? (
        <View
          pointerEvents="none"
          style={[
            styles.maneuverDot,
            {
              left: maneuverPx.x - 7,
              top: maneuverPx.y - 7,
              backgroundColor: '#FFFFFF',
              borderColor: theme.warning,
            },
          ]}
        />
      ) : null}

      {/* Clinic Branch Markers (hidden in single-pin edit mode if editing same pin) */}
      {!onEditablePinChange
        ? validBranches.map((b) => {
            const px = latLngToViewportPx(
              { latitude: b.latitude!, longitude: b.longitude! },
              center,
              zoom,
              size.width,
              size.height,
            );
            if (px.x < -80 || px.x > size.width + 80 || px.y < -60 || px.y > size.height + 60) {
              return null;
            }
            const isSelected = b.id === selectedBranchId || validBranches.length === 1;
            return (
              <Pressable
                key={b.id}
                accessibilityRole="button"
                accessibilityLabel={b.name}
                onPress={() => onSelectBranch?.(b.id)}
                style={[
                  styles.branchPin,
                  {
                    left: px.x,
                    top: px.y,
                    backgroundColor: isSelected ? theme.danger : theme.surface,
                    borderColor: isSelected ? '#FFFFFF' : theme.primary,
                  },
                ]}>
                <Icon name="medkit" size={13} rawColor={isSelected ? '#FFFFFF' : theme.primary} />
                <ThemedText
                  type="caption"
                  numberOfLines={1}
                  style={{ color: isSelected ? '#FFFFFF' : theme.text, fontWeight: '700' }}>
                  {b.name.replace('ClinicCare ', '')}
                </ThemedText>
              </Pressable>
            );
          })
        : null}

      {/* Admin Draggable Clinic Pin */}
      {editablePinPx && onEditablePinChange ? (
        <View
          accessibilityLabel="Kéo thả ghim vị trí phòng khám"
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderTerminationRequest={() => false}
          onResponderGrant={handlePinDragGrant}
          onResponderMove={handlePinDragMove}
          onResponderRelease={handlePinDragRelease}
          onResponderTerminate={handlePinDragRelease}
          style={[
            styles.draggablePinWrap,
            {
              left: editablePinPx.x - 24,
              top: editablePinPx.y - 44,
              transform: [{ scale: draggingPin ? 1.15 : 1 }],
            },
          ]}>
          <View style={[styles.draggablePinHead, { backgroundColor: theme.danger, borderColor: '#FFFFFF' }]}>
            <Icon name="location" size={20} rawColor="#FFFFFF" />
          </View>
          <View style={[styles.draggablePinShadow, { backgroundColor: 'rgba(15, 23, 42, 0.35)' }]} />
        </View>
      ) : null}

      {/* Live Patient GPS Marker */}
      {userPx ? (
        <View
          pointerEvents="none"
          style={[styles.userPinWrap, { left: userPx.x - 18, top: userPx.y - 18 }]}>
          <View
            style={[
              styles.userHalo,
              {
                backgroundColor:
                  userAccuracyMeters && userAccuracyMeters > 50
                    ? 'rgba(245, 158, 11, 0.25)'
                    : 'rgba(37, 99, 235, 0.22)',
              },
            ]}
          />
          <View style={[styles.userDot, { backgroundColor: '#2563EB', borderColor: '#FFFFFF' }]} />
        </View>
      ) : null}

      {/* Top-Left Map Style Toggle + Editable Hint */}
      <View style={styles.topLeftControls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Chuyển chế độ bản đồ"
          onPress={() => setMapStyle((s) => (s === 'osm' ? 'carto_light' : 'osm'))}
          style={[styles.controlChip, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="layers-outline" size={16} color="primary" />
          <ThemedText type="caption" themeColor="text">
            {mapStyle === 'osm' ? 'OSM' : 'Tối giản'}
          </ThemedText>
        </Pressable>
        {onEditablePinChange ? (
          <View
            pointerEvents="none"
            style={[styles.editHintChip, { backgroundColor: theme.surface, borderColor: theme.primary }]}>
            <Icon name="move-outline" size={14} color="primary" />
            <ThemedText type="caption" themeColor="primary">
              Chạm bản đồ hoặc kéo ghim đỏ
            </ThemedText>
          </View>
        ) : pickOriginMode && onPickOrigin ? (
          <View
            pointerEvents="none"
            style={[styles.editHintChip, { backgroundColor: theme.surface, borderColor: theme.primary }]}>
            <Icon name="locate-outline" size={14} color="primary" />
            <ThemedText type="caption" themeColor="primary">
              Chạm lên bản đồ để chọn điểm xuất phát
            </ThemedText>
          </View>
        ) : null}
      </View>

      {/* Right-Side Zoom, Fit Route & Recenter Controls */}
      <View style={styles.rightControls}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Phóng to bản đồ"
          onPress={() => setManualViewport({ forSig: viewportSig, center, zoom: clampZoom(zoom + 1) })}
          style={[styles.controlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="add" size={20} color="text" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Thu nhỏ bản đồ"
          onPress={() => setManualViewport({ forSig: viewportSig, center, zoom: clampZoom(zoom - 1) })}
          style={[styles.controlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="remove" size={20} color="text" />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Hiển thị toàn tuyến đường"
          onPress={fitAllPoints}
          style={[styles.controlBtn, { backgroundColor: theme.surface, borderColor: theme.border }]}>
          <Icon name="scan-outline" size={18} color="primary" />
        </Pressable>
        {userCoords ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Về vị trí hiện tại"
            onPress={recenterUser}
            style={[
              styles.controlBtn,
              {
                backgroundColor: followUser ? theme.primary : theme.surface,
                borderColor: followUser ? theme.primary : theme.border,
              },
            ]}>
            <Icon name="locate" size={18} rawColor={followUser ? '#FFFFFF' : theme.primary} />
          </Pressable>
        ) : null}
      </View>

      {/* Attribution Badge */}
      <View pointerEvents="none" style={styles.attribution}>
        <ThemedText type="caption" style={styles.attributionText}>
          © OpenStreetMap · Zoom {zoom}
        </ThemedText>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  viewport: {
    width: '100%',
    borderRadius: Radius.md,
    borderWidth: 1,
    overflow: 'hidden',
    position: 'relative',
  },
  tile: {
    position: 'absolute',
    width: TILE_SIZE,
    height: TILE_SIZE,
  },
  offlineOverlay: {
    position: 'absolute',
    bottom: Spacing.two + 24,
    left: Spacing.two,
    right: 60,
    zIndex: 20,
    flexDirection: 'row',
    alignItems: 'center',
    gap: Spacing.two,
    padding: Spacing.two,
    borderRadius: Radius.sm,
    borderWidth: 1,
  },
  retryTileBtn: {
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
    borderRadius: Radius.sm,
    borderWidth: 1,
    minHeight: 32,
    justifyContent: 'center',
  },
  flex: { flex: 1 },
  routeSegment: {
    position: 'absolute',
    height: 6,
    borderRadius: 3,
    zIndex: 4,
  },
  maneuverDot: {
    position: 'absolute',
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 3,
    zIndex: 6,
  },
  branchPin: {
    position: 'absolute',
    transform: [{ translateX: -52 }, { translateY: -28 }],
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: Radius.full,
    borderWidth: 2,
    maxWidth: 150,
    zIndex: 8,
  },
  draggablePinWrap: {
    position: 'absolute',
    width: 48,
    height: 48,
    alignItems: 'center',
    justifyContent: 'flex-end',
    zIndex: 12,
  },
  draggablePinHead: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  draggablePinShadow: {
    width: 12,
    height: 5,
    borderRadius: 3,
    marginTop: 2,
  },
  userPinWrap: {
    position: 'absolute',
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 10,
  },
  userHalo: {
    position: 'absolute',
    width: 36,
    height: 36,
    borderRadius: 18,
  },
  userDot: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2.5,
  },
  topLeftControls: {
    position: 'absolute',
    top: Spacing.two,
    left: Spacing.two,
    gap: 6,
    zIndex: 15,
  },
  controlChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.two,
    paddingVertical: 6,
    borderRadius: Radius.full,
    borderWidth: 1,
    minHeight: 36,
    alignSelf: 'flex-start',
  },
  editHintChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: Spacing.two,
    paddingVertical: 4,
    borderRadius: Radius.full,
    borderWidth: 1,
  },
  rightControls: {
    position: 'absolute',
    top: Spacing.two,
    right: Spacing.two,
    gap: 6,
    zIndex: 15,
  },
  controlBtn: {
    width: 44,
    height: 44,
    borderRadius: Radius.md,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  attribution: {
    position: 'absolute',
    bottom: 4,
    left: 6,
    backgroundColor: 'rgba(15, 23, 42, 0.65)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    zIndex: 15,
  },
  attributionText: {
    color: '#FFFFFF',
    fontSize: 10,
  },
});
