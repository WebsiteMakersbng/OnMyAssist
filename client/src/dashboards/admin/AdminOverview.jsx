import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../api.js';
import { ArrowRight, Briefcase, IdCard, Inbox, Pin } from '../../components/Icons.jsx';

const countWhere = (list, test) => list.filter(test).length;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

function Tile({ to, icon: Icon, tone, title, value, unit, detail, alert }) {
  return (
    <li>
      <Link to={to} className={`dash-tile${alert ? ' dash-tile--alert' : ''}`}>
        <span className={`icon-tile icon-tile--${tone}`}>
          <Icon size={20} />
        </span>
        <span className="dash-tile__title">{title}</span>
        <span className="dash-tile__figure">
          <strong>{value}</strong> {unit}
        </span>
        <span className="dash-tile__detail">{detail}</span>
        <span className="dash-tile__open">
          <ArrowRight size={14} />
        </span>
      </Link>
    </li>
  );
}

// Landing page of the admin dashboard: one tile per section, with live counts.
export default function AdminOverview({ token, monitor }) {
  const [areas, setAreas] = useState(null);
  const [services, setServices] = useState(null);
  const [error, setError] = useState('');
  const { requests, employees, employeesLoaded } = monitor;

  useEffect(() => {
    let active = true;
    Promise.all([api('/admin/areas', { token }), api('/admin/services', { token })])
      .then(([areaData, serviceData]) => {
        if (!active) return;
        setAreas(areaData.areas);
        setServices(serviceData.services);
      })
      .catch((loadError) => active && setError(loadError.message));
    return () => {
      active = false;
    };
  }, [token]);

  const unassigned = requests ? countWhere(requests, (item) => item.status === 'new') : 0;
  const waiting = requests ? countWhere(requests, (item) => item.status === 'assigned') : 0;
  const ongoing = requests ? countWhere(requests, (item) => ['accepted', 'in_progress'].includes(item.status)) : 0;
  const activeStaff = countWhere(employees, (item) => item.isActive);
  const pendingOffers = employees.reduce((total, item) => total + item.pendingJobs, 0);

  return (
    <section className="dash-section">
      {(error || monitor.error) && (
        <p className="alert" role="alert">
          {error || monitor.error}
        </p>
      )}
      <ul className="dash-tiles">
        <Tile
          to="requests"
          icon={Inbox}
          tone="indigo"
          title="Requests"
          value={requests ? unassigned : '–'}
          unit="to assign"
          detail={requests ? `${waiting} waiting · ${ongoing} ongoing · ${requests.length} total` : 'Loading…'}
          alert={unassigned > 0}
        />
        <Tile
          to="employees"
          icon={IdCard}
          tone="teal"
          title="Employees"
          value={employeesLoaded ? activeStaff : '–'}
          unit="active"
          detail={
            employeesLoaded
              ? `${employees.length} total · ${plural(pendingOffers, 'offer')} pending`
              : 'Loading…'
          }
        />
        <Tile
          to="areas"
          icon={Pin}
          tone="amber"
          title="Areas"
          value={areas ? areas.length : '–'}
          unit="covered"
          detail={
            areas
              ? `${countWhere(areas, (item) => item.employeeCount === 0)} without an employee`
              : 'Loading…'
          }
        />
        <Tile
          to="services"
          icon={Briefcase}
          tone="rose"
          title="Services"
          value={services ? countWhere(services, (item) => item.isActive) : '–'}
          unit="live"
          detail={services ? `${countWhere(services, (item) => !item.isActive)} hidden` : 'Loading…'}
        />
      </ul>
    </section>
  );
}
