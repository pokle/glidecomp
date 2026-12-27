/**
 * The 3D view's compass (mapbox-provider.ts): a rose in the map's corner that
 * tilts with the camera's pitch and turns against its bearing. The reader can
 * drag it anywhere in the map.
 */
import type * as mapboxgl from 'mapbox-gl';

export interface CompassControl {
  /** Put the compass on the map, if it is not there already. */
  create(): void;
  /** Turn and tilt it to the camera. */
  update(): void;
  remove(): void;
}

export function createCompassControl(map: mapboxgl.Map): CompassControl {
  let compassElement: HTMLElement | null = null;

  function create(): void {
    if (compassElement) return;
    const wrapper = document.createElement('div');
    Object.assign(wrapper.style, {
      position: 'absolute',
      bottom: 'calc(15% + 8px)',
      right: '8px',
      width: '160px',
      height: '160px',
      pointerEvents: 'auto',
      perspective: '300px',
      zIndex: '10',
      cursor: 'grab',
      touchAction: 'none',
    });
    const img = document.createElement('img');
    img.src = '/compass.svg';
    img.draggable = false;
    Object.assign(img.style, {
      width: '100%',
      height: '100%',
      transformOrigin: 'center center',
    });
    wrapper.appendChild(img);
    map.getContainer().appendChild(wrapper);
    compassElement = wrapper;
    update();

    // Drag support
    let dragging = false;
    let offsetX = 0;
    let offsetY = 0;

    function onPointerDown(e: PointerEvent) {
      dragging = true;
      offsetX = e.clientX - wrapper.getBoundingClientRect().left;
      offsetY = e.clientY - wrapper.getBoundingClientRect().top;
      wrapper.setPointerCapture(e.pointerId);
      wrapper.style.cursor = 'grabbing';
      // Clear anchored positioning so left/top take effect
      wrapper.style.right = '';
      wrapper.style.bottom = '';
      const rect = wrapper.getBoundingClientRect();
      const containerRect = map.getContainer().getBoundingClientRect();
      wrapper.style.left = `${rect.left - containerRect.left}px`;
      wrapper.style.top = `${rect.top - containerRect.top}px`;
      e.preventDefault();
      e.stopPropagation();
    }

    function onPointerMove(e: PointerEvent) {
      if (!dragging) return;
      const containerRect = map.getContainer().getBoundingClientRect();
      let newLeft = e.clientX - containerRect.left - offsetX;
      let newTop = e.clientY - containerRect.top - offsetY;
      // Clamp within container
      newLeft = Math.max(0, Math.min(newLeft, containerRect.width - wrapper.offsetWidth));
      newTop = Math.max(0, Math.min(newTop, containerRect.height - wrapper.offsetHeight));
      wrapper.style.left = `${newLeft}px`;
      wrapper.style.top = `${newTop}px`;
      e.preventDefault();
      e.stopPropagation();
    }

    function onPointerUp(e: PointerEvent) {
      if (!dragging) return;
      dragging = false;
      wrapper.releasePointerCapture(e.pointerId);
      wrapper.style.cursor = 'grab';
      e.stopPropagation();
    }

    wrapper.addEventListener('pointerdown', onPointerDown);
    wrapper.addEventListener('pointermove', onPointerMove);
    wrapper.addEventListener('pointerup', onPointerUp);
  }

  function update(): void {
    if (!compassElement) return;
    const img = compassElement.querySelector('img') as HTMLImageElement;
    if (!img) return;
    const bearing = map.getBearing();
    const pitch = map.getPitch();
    img.style.transform = `rotateX(${pitch * 0.8}deg) rotateZ(${-bearing}deg)`;
  }

  function remove(): void {
    if (compassElement) {
      compassElement.remove();
      compassElement = null;
    }
  }

  return { create, update, remove };
}
