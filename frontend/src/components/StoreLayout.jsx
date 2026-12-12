import { Heart, Search, ShoppingBag, UserRound } from 'lucide-react'
import { useEffect } from 'react'
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router'
import { useAuth } from '../AuthContext.jsx'
import { useCart } from '../CartContext.jsx'
import { isBackInStock, useWishlist } from './ProductGrid.jsx'
import { ReturnUpdates } from './Returns.jsx'

export function BrandLink() {
  return (
    <Link to="/" className="brand-link" aria-label="Buyora home">
      <span className="brand-icon"><ShoppingBag size={19} aria-hidden="true" /></span>
      Buyora
    </Link>
  )
}

export function StoreSearch() {
  const location = useLocation()
  const navigate = useNavigate()
  const search = location.pathname === '/products' ? new URLSearchParams(location.search).get('q') ?? '' : ''

  function submit(event) {
    event.preventDefault()
    const query = new FormData(event.currentTarget).get('q').trim()
    navigate(query ? `/products?${new URLSearchParams({ q: query })}` : '/products')
  }

  return (
    <form key={location.pathname + location.search} className="store-search" role="search" aria-label="Store search" onSubmit={submit}>
      <input type="search" name="q" aria-label="Search products" placeholder="Search products" maxLength={100} defaultValue={search} />
      <button type="submit" aria-label="Submit product search"><Search size={18} aria-hidden="true" /></button>
    </form>
  )
}

export function AccountLink() {
  const { user, loading, sessionError } = useAuth()
  const name = user?.name
  const label = name ? `My account, ${name}` : undefined

  return (
    <Link to={user || sessionError ? '/account' : '/login'} className="account-link account-nav-link"
      aria-label={label} title={label}>
      <UserRound size={17} aria-hidden="true" />
      {name ? <span className="account-nav-name" dir="auto">{name}</span> : (
        <span className="sr-only min-[360px]:not-sr-only">{loading || user || sessionError ? 'Account' : 'Sign in'}</span>
      )}
    </Link>
  )
}

function Navbar() {
  const { count } = useCart()
  const wishlist = useWishlist()
  const backInStock = wishlist?.stockAlerts.filter(isBackInStock).length ?? 0
  const navClass = ({ isActive }) => isActive ? 'nav-link nav-link-active' : 'nav-link'

  return (
    <header className="store-header">
      <nav aria-label="Main navigation" className="store-nav shell">
        <BrandLink />
        <div className="nav-pages">
          <NavLink end to="/" className={navClass}>Home</NavLink>
          <NavLink to="/products" className={navClass}>Shop</NavLink>
          <Link to="/#categories" className="nav-link">Categories</Link>
        </div>
        <StoreSearch />
        <div className="nav-actions">
          <NavLink to="/wishlist" className="account-link"
            aria-label={backInStock ? `Wishlist, ${backInStock} back in stock` : 'Wishlist'} title="Wishlist">
            <Heart size={18} aria-hidden="true" />
            {backInStock > 0 && <span className="cart-count">{backInStock}</span>}
          </NavLink>
          <NavLink to="/cart" className="account-link" aria-label={`Cart, ${count} ${count === 1 ? 'item' : 'items'}`} title="Cart">
            <ShoppingBag size={18} aria-hidden="true" />
            <span className="cart-count">{count}</span>
          </NavLink>
          <AccountLink />
        </div>
      </nav>
    </header>
  )
}

function Footer() {
  return (
    <footer className="store-footer">
      <div className="shell footer-content">
        <div>
          <BrandLink />
          <p className="mt-3 text-sm text-stone-600">Discover More. Shop Better.</p>
        </div>
        <nav className="footer-links" aria-label="Footer navigation">
          <Link to="/products">Shop all products</Link>
          <Link to="/account">My account</Link>
        </nav>
      </div>
    </footer>
  )
}

export default function StoreLayout() {
  const location = useLocation()
  const { pending } = useCart()
  const { user } = useAuth()

  useEffect(() => {
    if (location.hash === '#categories') {
      document.getElementById('categories')?.scrollIntoView()
    } else if (location.hash === '#search') {
      document.getElementById('search')?.focus()
    } else {
      window.scrollTo(0, 0)
    }
  }, [location])

  return (
    <div className="store-layout">
      <Navbar />
      <main className="shell store-main">
        {user && <ReturnUpdates key={user.id} />}
        {pending.length > 0 && location.pathname !== '/cart' && (
          <p className="checkout-panel mb-4" role="status">
            Some guest cart items exceeded your cart limits. <Link className="text-link" to="/cart">Review items</Link>
          </p>
        )}
        <Outlet />
      </main>
      <Footer />
    </div>
  )
}
