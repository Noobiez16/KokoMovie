// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import {
  CardGridSkeleton,
  CatalogGridSkeleton,
  CatalogHeroSkeleton,
  CatalogRowSkeleton,
  ListRowSkeleton,
  SkeletonBox,
} from './Skeleton'

afterEach(() => {
  cleanup()
})

describe('Skeleton primitives', () => {
  it('renders SkeletonBox with shimmer class', () => {
    const { container } = render(<SkeletonBox className="h-6 w-24" />)
    const box = container.firstElementChild
    expect(box).toBeTruthy()
    expect(box?.className).toContain('km-skeleton')
    expect(box?.className).toContain('h-6 w-24')
  })

  it('renders composite skeletons with accessible status semantics and no km-data-enter', () => {
    const { container: heroContainer } = render(<CatalogHeroSkeleton />)
    expect(heroContainer.querySelector('[role="status"][aria-busy="true"]')).toBeTruthy()
    expect(heroContainer.querySelector('.km-data-enter')).toBeNull()
    expect(heroContainer.querySelectorAll('.km-skeleton').length).toBeGreaterThan(0)

    const { container: rowContainer } = render(<CatalogRowSkeleton count={5} />)
    expect(rowContainer.querySelector('[role="status"][aria-busy="true"]')).toBeTruthy()
    expect(rowContainer.querySelector('.km-data-enter')).toBeNull()

    const { container: gridContainer } = render(<CatalogGridSkeleton count={8} ariaLabel="Loading titles" />)
    const gridStatus = screen.getByRole('status', { name: 'Loading titles' })
    expect(gridStatus.getAttribute('aria-busy')).toBe('true')
    expect(gridStatus.children.length).toBe(8)
    expect(gridContainer.querySelector('.km-data-enter')).toBeNull()

    const { container: listContainer } = render(<ListRowSkeleton count={3} ariaLabel="Loading rows" />)
    const listStatus = screen.getByRole('status', { name: 'Loading rows' })
    expect(listStatus.getAttribute('aria-busy')).toBe('true')
    expect(listStatus.children.length).toBe(3)
    expect(listContainer.querySelector('.km-data-enter')).toBeNull()

    const { container: cardGridContainer } = render(<CardGridSkeleton count={4} ariaLabel="Loading cards" />)
    const cardGridStatus = screen.getByRole('status', { name: 'Loading cards' })
    expect(cardGridStatus.getAttribute('aria-busy')).toBe('true')
    expect(cardGridStatus.children.length).toBe(4)
    expect(cardGridContainer.querySelector('.km-data-enter')).toBeNull()
  })
})
